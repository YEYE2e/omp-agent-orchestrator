import type { CancellationReason } from "../../transport/cancellation";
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
import { OpenCodeAcpClient } from "./acp-client";
import {
	DEFAULT_OPENCODE_CAPABILITIES,
	detectOpenCodeAvailability,
	listOpenCodeModels,
} from "./capabilities";
import { OpenCodeCliClient } from "./cli-client";

export class OpenCodeAdapter implements ExternalAgentAdapter {
	readonly provider = "opencode" as const;
	private readonly acp: OpenCodeAcpClient;
	private readonly cli: OpenCodeCliClient;
	private readonly cliSessions = new Map<string, AgentSession>();
	private cachedCapabilities: AgentCapabilities = DEFAULT_OPENCODE_CAPABILITIES;

	constructor(private readonly binaryPath = "opencode") {
		this.acp = new OpenCodeAcpClient(binaryPath);
		this.cli = new OpenCodeCliClient(binaryPath);
	}

	detectAvailability(): Promise<AgentAvailability> {
		return detectOpenCodeAvailability(this.binaryPath);
	}

	async getVersion(): Promise<string | null> {
		const av = await this.detectAvailability();
		return av.available ? (av.version ?? null) : null;
	}

	async getCapabilities(): Promise<AgentCapabilities> {
		return this.cachedCapabilities;
	}

	listModels(): Promise<string[]> {
		return listOpenCodeModels(this.binaryPath);
	}

	async createSession(options: CreateSessionOptions): Promise<AgentSession> {
		const transport = options.transport === "auto" || !options.transport ? "acp" : options.transport;

		if (transport === "acp") {
			const res = await this.acp.createOrResumeSession({
				role: options.role,
				workspaceRoot: options.workspaceRoot,
				additionalDirectories: options.additionalDirectories,
				model: options.model,
				permissionBroker: options.permissionBroker,
				onEvent: options.onEvent,
			});
			this.cachedCapabilities = {
				...DEFAULT_OPENCODE_CAPABILITIES,
				...res.capabilities,
				supportsHeadlessOnce: true,
			};
			return res.session;
		}

		if (transport === "cli") {
			const now = new Date().toISOString();
			const session: AgentSession = {
				sessionId: `oc-cli-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
				provider: "opencode",
				role: options.role,
				transport: "cli",
				workspaceRoot: options.workspaceRoot,
				modelRequested: options.model ?? null,
				modelEffective: options.model ?? null,
				status: "ready",
				resumable: true,
				createdAt: now,
				lastActiveAt: now,
			};
			this.cliSessions.set(session.sessionId, session);
			return session;
		}

		throw new ExecutionError("UNSUPPORTED_CAPABILITY", `Unknown OpenCode transport '${transport}'`, {
			provider: "opencode",
		});
	}

	async resumeSession(options: ResumeSessionOptions): Promise<AgentSession> {
		const transport = options.transport === "auto" || !options.transport ? "acp" : options.transport;
		if (transport === "acp") {
			const res = await this.acp.createOrResumeSession({
				role: options.role,
				workspaceRoot: options.workspaceRoot,
				additionalDirectories: options.additionalDirectories,
				model: options.model,
				resumeSessionId: options.sessionId,
				permissionBroker: options.permissionBroker,
				onEvent: options.onEvent,
			});
			return res.session;
		}
		if (transport === "cli") {
			const now = new Date().toISOString();
			const session: AgentSession = {
				sessionId: options.sessionId,
				provider: "opencode",
				role: options.role,
				transport: "cli",
				workspaceRoot: options.workspaceRoot,
				modelRequested: options.model ?? null,
				modelEffective: options.model ?? null,
				status: "ready",
				resumable: true,
				createdAt: now,
				lastActiveAt: now,
			};
			this.cliSessions.set(session.sessionId, session);
			return session;
		}
		throw new ExecutionError("UNSUPPORTED_CAPABILITY", `Unsupported OpenCode transport '${transport}'`, {
			provider: "opencode",
		});
	}

	async sendPrompt(
		session: AgentSession,
		task: AgentTask,
		options?: { onEvent?: (event: AgentEvent) => void; signal?: AbortSignal },
	): Promise<AgentResult> {
		if (session.transport === "acp") {
			return this.acp.sendPrompt(session.sessionId, task, options);
		}
		if (session.transport === "cli") {
			return this.cli.runTask(session, task, options);
		}
		throw new ExecutionError("UNSUPPORTED_CAPABILITY", `Unsupported OpenCode transport '${session.transport}'`, {
			provider: "opencode",
		});
	}

	async cancelTurn(sessionId: string, _reason?: CancellationReason): Promise<void> {
		if (this.acp.getSession(sessionId)) {
			await this.acp.cancelTurn(sessionId);
		}
	}

	async closeSession(sessionId: string): Promise<void> {
		await this.acp.closeSession(sessionId);
		this.cliSessions.delete(sessionId);
	}

	getSessionStatus(sessionId: string): AgentSession | undefined {
		return this.acp.getSession(sessionId) ?? this.cliSessions.get(sessionId);
	}

	async dispose(): Promise<void> {
		await this.acp.disposeAll();
		this.cliSessions.clear();
	}
}
