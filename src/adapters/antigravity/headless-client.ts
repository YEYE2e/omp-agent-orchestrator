import { NdjsonParser, writeNdjsonLine } from "../../transport/ndjson";
import { ManagedProcess, runOneShotProcess } from "../../transport/process";
import { classifyRemoteError } from "../acp-shared";
import {
	ExecutionError,
	type AgentEvent,
	type AgentResult,
	type AgentRole,
	type AgentSession,
	type AgentTask,
} from "../contracts";
import { mapAntigravityHeadlessEvent } from "./event-mapper";

interface StreamSessionState {
	proc: ManagedProcess;
	session: AgentSession;
	parser: NdjsonParser;
	busy: boolean;
}

export class AntigravityHeadlessClient {
	private readonly streamSessions = new Map<string, StreamSessionState>();

	constructor(private readonly binaryPath = "agy") {}

	createStreamSession(options: {
		role: AgentRole;
		workspaceRoot: string;
		model?: string | null;
		readOnly?: boolean;
		resumeSessionId?: string;
	}): AgentSession {
		const sessionId = options.resumeSessionId ?? `agy-hs-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
		const args = [
			"--input-format",
			"stream-json",
			"--output-format",
			"stream-json",
		];
		if (options.model) args.push("--model", options.model);
		if (options.readOnly) args.push("--mode", "plan");
		if (options.resumeSessionId) args.push("--conversation", options.resumeSessionId);

		const proc = new ManagedProcess({
			command: this.binaryPath,
			args,
			cwd: options.workspaceRoot,
		});

		const parser = new NdjsonParser({
			onMessage: () => {},
		});

		const now = new Date().toISOString();
		const session: AgentSession = {
			sessionId,
			provider: "antigravity",
			role: options.role,
			transport: "headless-stream",
			workspaceRoot: options.workspaceRoot,
			modelRequested: options.model ?? null,
			modelEffective: options.model ?? null,
			status: "ready",
			resumable: true,
			createdAt: now,
			lastActiveAt: now,
		};

		this.streamSessions.set(sessionId, { proc, session, parser, busy: false });
		return session;
	}

	async sendStreamPrompt(
		sessionId: string,
		task: AgentTask,
		options?: { onEvent?: (event: AgentEvent) => void; signal?: AbortSignal },
	): Promise<AgentResult> {
		const state = this.streamSessions.get(sessionId);
		if (!state) {
			throw new ExecutionError("PROTOCOL_ERROR", `No headless-stream session '${sessionId}'`, {
				provider: "antigravity",
			});
		}
		if (state.busy) {
			throw new ExecutionError(
				"PROTOCOL_ERROR",
				`Concurrent prompts on the same headless-stream session '${sessionId}' are prohibited`,
				{ provider: "antigravity", retryable: false },
			);
		}
		if (!state.proc.isRunning) {
			throw new ExecutionError("PROCESS_EXITED", `Headless-stream process for '${sessionId}' is not running`, {
				provider: "antigravity",
			});
		}

		state.busy = true;
		state.session.status = "running";
		const startedAt = Date.now();
		const chunks: string[] = [];

		return new Promise<AgentResult>((resolve, reject) => {
			let settled = false;
			const timeoutMs = task.timeoutMs ?? 240_000;
			const timer = setTimeout(() => {
				if (settled) return;
				settled = true;
				state.busy = false;
				state.session.status = "failed";
				reject(new ExecutionError("TIMEOUT", `Headless turn timed out after ${timeoutMs}ms`, {
					provider: "antigravity",
					retryable: true,
				}));
			}, timeoutMs);

			const cleanup = () => {
				clearTimeout(timer);
				state.proc.stdout.off("data", onData);
				options?.signal?.removeEventListener("abort", onAbort);
			};

			const onAbort = () => {
				if (settled) return;
				settled = true;
				cleanup();
				state.busy = false;
				state.session.status = "ready";
				reject(new ExecutionError("CANCELLED", "Headless turn cancelled", { provider: "antigravity" }));
			};
			options?.signal?.addEventListener("abort", onAbort, { once: true });

			const parser = new NdjsonParser({
				onMessage: (msg) => {
					const mapped = mapAntigravityHeadlessEvent(sessionId, msg);
					for (const ev of mapped.events) {
						if (ev.type === "text_delta") chunks.push(ev.text);
						options?.onEvent?.(ev);
					}
					if (mapped.isError) {
						if (settled) return;
						settled = true;
						cleanup();
						state.busy = false;
						state.session.status = "failed";
						reject(classifyRemoteError("antigravity", new Error(mapped.errorMessage ?? "Headless error")));
						return;
					}
					if (mapped.finalText !== undefined) {
						if (settled) return;
						settled = true;
						cleanup();
						state.busy = false;
						state.session.status = "ready";
						state.session.lastActiveAt = new Date().toISOString();
						resolve({
							sessionId,
							provider: "antigravity",
							role: state.session.role,
							transport: "headless-stream",
							status: "completed",
							stopReason: "end_turn",
							outputText: mapped.finalText || chunks.join(""),
							modelEffective: state.session.modelEffective,
							tokens: { inputTokens: null, outputTokens: null },
							durationMs: Date.now() - startedAt,
						});
					}
				},
			});

			const onData = (chunk: Buffer) => parser.push(chunk);
			state.proc.stdout.on("data", onData);

			void writeNdjsonLine(state.proc.stdin, {
				type: "user",
				message: { role: "user", content: task.prompt },
			}).catch((err) => {
				if (settled) return;
				settled = true;
				cleanup();
				state.busy = false;
				reject(classifyRemoteError("antigravity", err));
			});
		});
	}

	async runOnce(
		session: AgentSession,
		task: AgentTask,
		options?: { onEvent?: (event: AgentEvent) => void; signal?: AbortSignal },
	): Promise<AgentResult> {
		const startedAt = Date.now();
		const args = ["-p", task.prompt, "--output-format", "stream-json"];
		if (task.model ?? session.modelRequested) {
			args.push("--model", String(task.model ?? session.modelRequested));
		}
		if (task.readOnly) {
			args.push("--mode", "plan");
		}
		if (task.jsonSchema) {
			args.push("--json-schema", JSON.stringify(task.jsonSchema));
		}

		const res = await runOneShotProcess({
			command: this.binaryPath,
			args,
			cwd: task.workspaceRoot,
			timeoutMs: task.timeoutMs ?? 240_000,
			signal: options?.signal,
		});

		const chunks: string[] = [];
		let finalText: string | undefined;
		let errorMsg: string | undefined;

		const parser = new NdjsonParser({
			onMessage: (msg) => {
				const mapped = mapAntigravityHeadlessEvent(session.sessionId, msg);
				for (const ev of mapped.events) {
					if (ev.type === "text_delta") chunks.push(ev.text);
					options?.onEvent?.(ev);
				}
				if (mapped.isError) errorMsg = mapped.errorMessage;
				if (mapped.finalText !== undefined) finalText = mapped.finalText;
			},
		});
		parser.push(res.stdout);
		parser.flush();

		if (res.code !== 0 || errorMsg) {
			throw classifyRemoteError(
				"antigravity",
				new Error(errorMsg || res.stderr.trim() || `agy -p exited with code ${String(res.code)}`),
			);
		}

		return {
			sessionId: session.sessionId,
			provider: "antigravity",
			role: session.role,
			transport: "headless-once",
			status: "completed",
			stopReason: "end_turn",
			outputText: finalText || chunks.join(""),
			modelEffective: session.modelEffective,
			tokens: { inputTokens: null, outputTokens: null },
			durationMs: Date.now() - startedAt,
		};
	}

	async closeSession(sessionId: string): Promise<void> {
		const state = this.streamSessions.get(sessionId);
		if (!state) return;
		this.streamSessions.delete(sessionId);
		state.session.status = "closed";
		await state.proc.terminate();
	}

	getSession(sessionId: string): AgentSession | undefined {
		return this.streamSessions.get(sessionId)?.session;
	}

	async disposeAll(): Promise<void> {
		for (const id of [...this.streamSessions.keys()]) {
			await this.closeSession(id);
		}
	}
}
