import type { Writable } from "node:stream";

export interface NdjsonParserOptions {
	maxLineBytes?: number;
	onMessage: (message: unknown) => void;
	onError?: (error: Error, rawLine: string) => void;
}

/**
 * Incremental UTF-8 & CRLF-safe NDJSON parser with bounded line buffer.
 */
export class NdjsonParser {
	private readonly maxLineBytes: number;
	private readonly onMessage: (message: unknown) => void;
	private readonly onError?: (error: Error, rawLine: string) => void;
	private buffer = "";
	private decoder = new TextDecoder("utf-8");

	constructor(options: NdjsonParserOptions) {
		this.maxLineBytes = options.maxLineBytes ?? 4 * 1024 * 1024;
		this.onMessage = options.onMessage;
		this.onError = options.onError;
	}

	push(chunk: Buffer | Uint8Array | string): void {
		const text = typeof chunk === "string" ? chunk : this.decoder.decode(chunk, { stream: true });
		this.buffer += text;

		if (Buffer.byteLength(this.buffer, "utf8") > this.maxLineBytes && !this.buffer.includes("\n")) {
			const overflow = this.buffer.slice(0, 256);
			this.buffer = "";
			this.onError?.(new Error(`NDJSON line exceeded maxLineBytes (${this.maxLineBytes})`), overflow);
			return;
		}

		let newlineIdx = this.buffer.indexOf("\n");
		while (newlineIdx !== -1) {
			const rawLine = this.buffer.slice(0, newlineIdx).replace(/\r$/, "");
			this.buffer = this.buffer.slice(newlineIdx + 1);
			this.parseLine(rawLine);
			newlineIdx = this.buffer.indexOf("\n");
		}
	}

	flush(): void {
		const tail = this.decoder.decode();
		if (tail) this.buffer += tail;
		const trimmed = this.buffer.replace(/\r$/, "").trim();
		this.buffer = "";
		if (trimmed.length > 0) {
			this.parseLine(trimmed);
		}
	}

	private parseLine(rawLine: string): void {
		const trimmed = rawLine.trim();
		if (!trimmed) return;
		if (Buffer.byteLength(trimmed, "utf8") > this.maxLineBytes) {
			this.onError?.(
				new Error(`NDJSON line exceeded maxLineBytes (${this.maxLineBytes})`),
				trimmed.slice(0, 256),
			);
			return;
		}
		try {
			const parsed: unknown = JSON.parse(trimmed);
			this.onMessage(parsed);
		} catch (err) {
			const error = err instanceof Error ? err : new Error(String(err));
			this.onError?.(error, trimmed.slice(0, 512));
		}
	}
}

export async function writeNdjsonLine(stream: Writable, payload: unknown): Promise<void> {
	const line = `${JSON.stringify(payload)}\n`;
	if (!stream.writable) {
		throw new Error("Target stream is not writable");
	}
	const ok = stream.write(line, "utf8");
	if (!ok) {
		await new Promise<void>((resolve, reject) => {
			const onDrain = () => {
				cleanup();
				resolve();
			};
			const onError = (err: Error) => {
				cleanup();
				reject(err);
			};
			const cleanup = () => {
				stream.off("drain", onDrain);
				stream.off("error", onError);
			};
			stream.once("drain", onDrain);
			stream.once("error", onError);
		});
	}
}
