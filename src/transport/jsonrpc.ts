import { NdjsonParser, writeNdjsonLine } from "./ndjson";
import type { ManagedProcess } from "./process";

export interface JsonRpcErrorObject {
	code: number;
	message: string;
	data?: unknown;
}

export class JsonRpcRemoteError extends Error {
	constructor(
		public readonly code: number,
		message: string,
		public readonly data?: unknown,
	) {
		super(message);
		this.name = "JsonRpcRemoteError";
	}
}

interface PendingRequest {
	resolve: (value: unknown) => void;
	reject: (reason: Error) => void;
	timer?: ReturnType<typeof setTimeout>;
}

export type ServerRequestHandler = (method: string, params: unknown) => Promise<unknown>;
export type NotificationHandler = (method: string, params: unknown) => void;

export class JsonRpcClient {
	private nextId = 1;
	private readonly pending = new Map<number | string, PendingRequest>();
	private readonly parser: NdjsonParser;
	private serverRequestHandler?: ServerRequestHandler;
	private readonly notificationHandlers = new Set<NotificationHandler>();
	private closed = false;

	constructor(
		private readonly proc: ManagedProcess,
		private readonly onProtocolError?: (error: Error, rawLine: string) => void,
	) {
		this.parser = new NdjsonParser({
			onMessage: (msg) => {
				void this.handleIncoming(msg);
			},
			onError: (err, raw) => {
				this.onProtocolError?.(err, raw);
			},
		});

		this.proc.stdout.on("data", (chunk: Buffer) => {
			this.parser.push(chunk);
		});

		void this.proc.waitForExit().then((exit) => {
			this.closed = true;
			this.parser.flush();
			const err = new Error(
				`JSON-RPC process exited (code=${String(exit.code)}, signal=${String(exit.signal)})`,
			);
			for (const [id, entry] of this.pending.entries()) {
				if (entry.timer) clearTimeout(entry.timer);
				entry.reject(err);
				this.pending.delete(id);
			}
		});
	}

	setServerRequestHandler(handler: ServerRequestHandler): void {
		this.serverRequestHandler = handler;
	}

	onNotification(handler: NotificationHandler): () => void {
		this.notificationHandlers.add(handler);
		return () => {
			this.notificationHandlers.delete(handler);
		};
	}

	async request<T = unknown>(
		method: string,
		params: unknown,
		options: { timeoutMs?: number; signal?: AbortSignal } = {},
	): Promise<T> {
		if (this.closed || !this.proc.isRunning) {
			throw new Error(`Cannot send JSON-RPC request '${method}': process is not running`);
		}

		const id = this.nextId++;
		const timeoutMs = options.timeoutMs ?? 120_000;

		return new Promise<T>((resolve, reject) => {
			const entry: PendingRequest = {
				resolve: (v) => resolve(v as T),
				reject,
			};

			if (timeoutMs > 0) {
				entry.timer = setTimeout(() => {
					this.pending.delete(id);
					reject(new Error(`JSON-RPC request '${method}' timed out after ${timeoutMs}ms`));
				}, timeoutMs);
			}

			const onAbort = () => {
				if (entry.timer) clearTimeout(entry.timer);
				this.pending.delete(id);
				reject(new Error(`JSON-RPC request '${method}' aborted`));
			};

			if (options.signal) {
				if (options.signal.aborted) {
					onAbort();
					return;
				}
				options.signal.addEventListener("abort", onAbort, { once: true });
			}

			this.pending.set(id, entry);
			void writeNdjsonLine(this.proc.stdin, {
				jsonrpc: "2.0",
				id,
				method,
				params,
			}).catch((err) => {
				if (entry.timer) clearTimeout(entry.timer);
				this.pending.delete(id);
				reject(err instanceof Error ? err : new Error(String(err)));
			});
		});
	}

	async notify(method: string, params: unknown): Promise<void> {
		if (this.closed || !this.proc.isRunning) return;
		await writeNdjsonLine(this.proc.stdin, {
			jsonrpc: "2.0",
			method,
			params,
		});
	}

	async close(): Promise<void> {
		this.closed = true;
		await this.proc.terminate();
	}

	private async handleIncoming(raw: unknown): Promise<void> {
		if (typeof raw !== "object" || raw === null) return;
		const msg = raw as Record<string, unknown>;

		// Response to our request
		if ("id" in msg && msg.id !== undefined && !("method" in msg)) {
			const id = msg.id as number | string;
			const entry = this.pending.get(id);
			if (!entry) return;
			if (entry.timer) clearTimeout(entry.timer);
			this.pending.delete(id);

			if ("error" in msg && msg.error && typeof msg.error === "object") {
				const errObj = msg.error as JsonRpcErrorObject;
				entry.reject(new JsonRpcRemoteError(errObj.code ?? -32000, errObj.message ?? "Remote error", errObj.data));
			} else {
				entry.resolve(msg.result);
			}
			return;
		}

		// Server-initiated request (e.g. session/request_permission)
		if ("method" in msg && typeof msg.method === "string" && "id" in msg && msg.id !== undefined) {
			const id = msg.id as number | string;
			if (!this.serverRequestHandler) {
				await writeNdjsonLine(this.proc.stdin, {
					jsonrpc: "2.0",
					id,
					error: { code: -32601, message: `No handler registered for ${msg.method}` },
				});
				return;
			}
			try {
				const result = await this.serverRequestHandler(msg.method, msg.params);
				await writeNdjsonLine(this.proc.stdin, {
					jsonrpc: "2.0",
					id,
					result,
				});
			} catch (err) {
				const message = err instanceof Error ? err.message : String(err);
				await writeNdjsonLine(this.proc.stdin, {
					jsonrpc: "2.0",
					id,
					error: { code: -32000, message },
				});
			}
			return;
		}

		// Notification (e.g. session/update)
		if ("method" in msg && typeof msg.method === "string") {
			for (const handler of this.notificationHandlers) {
				try {
					handler(msg.method, msg.params);
				} catch {
					// Keep dispatching other listeners.
				}
			}
		}
	}
}
