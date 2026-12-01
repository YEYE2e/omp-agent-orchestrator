import type { CancellationReason } from "../../transport/cancellation";
import { runOneShotProcess } from "../../transport/process";
import { classifyRemoteError } from "../acp-shared";
import {
	ExecutionError,
	type AgentAvailability,
	type AgentCapabilities,
	type AgentEvent,
	type AgentResult,
	type AgentSession,
	type AgentTask,
	type CreateSessionOptions,
	type ExternalAgentAdapter,
	type ResumeSessionOptions,
} from "../contracts";

export async function detectCodexAvailability(binaryPath = "codex"): Promise<AgentAvailability> {
	try {
		const res = await runOneShotProcess({
			command: binaryPath,
			args: ["--version"],
			cwd: process.cwd(),
			timeoutMs: 8000,
		});
		if (res.code !== 0) {
			return {
				available: false,
				binaryPath,
				reason: res.stderr.trim() || `codex --version exited with code ${String(res.code)}`,
			};
		}
		return {
			available: true,
			binaryPath,
			version: res.stdout.trim(),
		};
	} catch (err) {
		return {
			available: false,
			binaryPath,
			reason: err instanceof Error ? err.message : String(err),
		};
	}
}

export const DEFAULT_CODEX_CAPABILITIES: AgentCapabilities = {
	supportsAcp: false,
	supportsHeadlessStream: false,
	supportsHeadlessOnce: true,
	supportsSessionResume: false,
	supportsSessionClose: false,
	supportsModelSelection: true,
	supportsStreamingEvents: false,
	supportsPermissionRequests: false,
	supportsCancellation: true,
	supportsJsonSchema: false,
	readOnlyEnforceable: true,
};

/**
 * Explicit opt-in adapter for official OpenAI Codex CLI (`codex exec` / `codex review`).
 * Never invoked automatically; only runs when explicitly configured or triggered by the user.
 */
export class CodexAdapter implements ExternalAgentAdapter {
	readonly provider = "codex" as const;
	private readonly sessions = new Map<string, AgentSession>();

	constructor(private readonly binaryPath = "codex") {}

	detectAvailability(): Promise<AgentAvailability> {
		return detectCodexAvailability(this.binaryPath);
	}

	async getVersion(): Promise<string | null> {
		const av = await this.detectAvailability();
		return av.available ? (av.version ?? null) : null;
	}

	async getCapabilities(): Promise<AgentCapabilities> {
		return DEFAULT_CODEX_CAPABILITIES;
	}

	async listModels(): Promise<string[]> {
		return [];
	}

	async createSession(options: CreateSessionOptions): Promise<AgentSession> {
		const now = new Date().toISOString();
		const session: AgentSession = {
			sessionId: `codex-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
			provider: "codex",
			role: options.role,
			transport: "cli",
			workspaceRoot: options.workspaceRoot,
			modelRequested: options.model ?? null,
			modelEffective: options.model ?? null,
			status: "ready",
			resumable: false,
			createdAt: now,
			lastActiveAt: now,
		};
		this.sessions.set(session.sessionId, session);
		return session;
	}

	async resumeSession(_options: ResumeSessionOptions): Promise<AgentSession> {
		throw new ExecutionError("UNSUPPORTED_CAPABILITY", "Codex CLI one-shot adapter does not support session resume", {
			provider: "codex",
		});
	}

	async sendPrompt(
		session: AgentSession,
		task: AgentTask,
		options?: { onEvent?: (event: AgentEvent) => void; signal?: AbortSignal },
	): Promise<AgentResult> {
		const startedAt = Date.now();
		const args = session.role === "reviewer" ? ["review"] : ["exec"];
		if (task.model ?? session.modelRequested) {
			args.push("--model", String(task.model ?? session.modelRequested));
		}
		args.push(task.prompt);

		const res = await runOneShotProcess({
			command: this.binaryPath,
			args,
			cwd: task.workspaceRoot,
			timeoutMs: task.timeoutMs ?? 300_000,
			signal: options?.signal,
		});

		if (res.code !== 0) {
			throw classifyRemoteError(
				"codex",
				new Error(res.stderr.trim() || `codex exited with code ${String(res.code)}`),
			);
		}

		const outputText = res.stdout.trim();
		if (outputText) {
			options?.onEvent?.({ type: "text_delta", sessionId: session.sessionId, text: outputText });
		}
		options?.onEvent?.({ type: "turn_completed", sessionId: session.sessionId, stopReason: "end_turn" });

		return {
			sessionId: session.sessionId,
			provider: "codex",
			role: session.role,
			transport: "cli",
			status: "completed",
			stopReason: "end_turn",
			outputText,
			modelEffective: session.modelEffective,
			tokens: { inputTokens: null, outputTokens: null },
			durationMs: Date.now() - startedAt,
		};
	}

	async cancelTurn(_sessionId: string, _reason?: CancellationReason): Promise<void> {}

	async closeSession(sessionId: string): Promise<void> {
		this.sessions.delete(sessionId);
	}

	getSessionStatus(sessionId: string): AgentSession | undefined {
		return this.sessions.get(sessionId);
	}

	async dispose(): Promise<void> {
		this.sessions.clear();
	}
}
