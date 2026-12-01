import type { PermissionBroker } from "../../security/permissions";
import { AcpConnection, extractEffectiveModel, mapAcpSessionUpdate } from "../acp-shared";
import {
	ExecutionError,
	type AgentCapabilities,
	type AgentEvent,
	type AgentResult,
	type AgentRole,
	type AgentSession,
	type AgentTask,
} from "../contracts";

interface ManagedOpenCodeAcpSession {
	connection: AcpConnection;
	session: AgentSession;
	listeners: Set<(event: AgentEvent) => void>;
}

export class OpenCodeAcpClient {
	private readonly sessions = new Map<string, ManagedOpenCodeAcpSession>();

	constructor(private readonly binaryPath = "opencode") {}

	async createOrResumeSession(options: {
		role: AgentRole;
		workspaceRoot: string;
		additionalDirectories?: string[];
		model?: string | null;
		resumeSessionId?: string;
		permissionBroker: PermissionBroker;
		onEvent?: (event: AgentEvent) => void;
	}): Promise<{ session: AgentSession; capabilities: AgentCapabilities }> {
		const listeners = new Set<(event: AgentEvent) => void>();
		if (options.onEvent) listeners.add(options.onEvent);

		let resolvedSessionId = options.resumeSessionId ?? "";

		const connection = new AcpConnection(
			"opencode",
			this.binaryPath,
			["acp"],
			options.workspaceRoot,
			options.permissionBroker,
			options.role,
			(method, params) => {
				if (method === "session/update") {
					const events = mapAcpSessionUpdate(resolvedSessionId, params);
					for (const ev of events) {
						for (const listener of listeners) listener(ev);
					}
				}
			},
		);

		try {
			const init = await connection.initialize();
			const capabilities = connection.parseCapabilities(init);

			const sessionRes = options.resumeSessionId
				? await connection.loadSession({
						sessionId: options.resumeSessionId,
						cwd: options.workspaceRoot,
					})
				: await connection.newSession({
						cwd: options.workspaceRoot,
						additionalDirectories: options.additionalDirectories,
						model: options.model,
					});

			resolvedSessionId = sessionRes.sessionId || options.resumeSessionId || `oc-${Date.now()}`;
			if (options.model) {
				await connection.setConfigOption(resolvedSessionId, "model", options.model);
			}
			const now = new Date().toISOString();
			const session: AgentSession = {
				sessionId: resolvedSessionId,
				provider: "opencode",
				role: options.role,
				transport: "acp",
				workspaceRoot: options.workspaceRoot,
				modelRequested: options.model ?? null,
				modelEffective: options.model ?? extractEffectiveModel(sessionRes),
				status: "ready",
				resumable: capabilities.supportsSessionResume,
				createdAt: now,
				lastActiveAt: now,
			};

			this.sessions.set(resolvedSessionId, { connection, session, listeners });
			for (const listener of listeners) {
				listener({
					type: "session_ready",
					sessionId: resolvedSessionId,
					modelEffective: session.modelEffective,
				});
			}
			return { session, capabilities };
		} catch (err) {
			await connection.dispose();
			throw err;
		}
	}

	async sendPrompt(
		sessionId: string,
		task: AgentTask,
		options?: { onEvent?: (event: AgentEvent) => void; signal?: AbortSignal },
	): Promise<AgentResult> {
		const managed = this.sessions.get(sessionId);
		if (!managed) {
			throw new ExecutionError("PROTOCOL_ERROR", `No active OpenCode ACP session '${sessionId}'`, {
				provider: "opencode",
			});
		}

		const startedAt = Date.now();
		managed.session.status = "running";
		managed.session.lastActiveAt = new Date().toISOString();

		const chunks: string[] = [];
		const turnListener = (ev: AgentEvent) => {
			if (ev.type === "text_delta") chunks.push(ev.text);
			options?.onEvent?.(ev);
		};
		managed.listeners.add(turnListener);

		try {
			const result = await managed.connection.prompt(sessionId, task.prompt, {
				timeoutMs: task.timeoutMs ?? 600_000,
				signal: options?.signal,
			});
			managed.session.status = "ready";
			managed.session.lastActiveAt = new Date().toISOString();

			const stopReason = result.stopReason ?? "end_turn";
			options?.onEvent?.({ type: "turn_completed", sessionId, stopReason });

			return {
				sessionId,
				provider: "opencode",
				role: managed.session.role,
				transport: "acp",
				status: stopReason === "cancelled" ? "cancelled" : "completed",
				stopReason,
				outputText: chunks.join(""),
				modelEffective: managed.session.modelEffective,
				tokens: result.usage
					? {
							inputTokens: result.usage.inputTokens ?? null,
							outputTokens: result.usage.outputTokens ?? null,
						}
					: { inputTokens: null, outputTokens: null },
				durationMs: Date.now() - startedAt,
			};
		} catch (err) {
			managed.session.status = "failed";
			throw err;
		} finally {
			managed.listeners.delete(turnListener);
		}
	}

	async cancelTurn(sessionId: string): Promise<void> {
		const managed = this.sessions.get(sessionId);
		if (managed) {
			await managed.connection.cancel(sessionId);
		}
	}

	async closeSession(sessionId: string): Promise<void> {
		const managed = this.sessions.get(sessionId);
		if (!managed) return;
		this.sessions.delete(sessionId);
		managed.session.status = "closed";
		await managed.connection.closeSession(sessionId);
		await managed.connection.dispose();
	}

	getSession(sessionId: string): AgentSession | undefined {
		return this.sessions.get(sessionId)?.session;
	}

	async disposeAll(): Promise<void> {
		for (const id of [...this.sessions.keys()]) {
			await this.closeSession(id);
		}
	}
}
