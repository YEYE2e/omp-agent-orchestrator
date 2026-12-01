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
import { AntigravityAcpClient } from "./acp-client";
import {
	DEFAULT_ANTIGRAVITY_CAPABILITIES,
	detectAntigravityAvailability,
	listAntigravityModels,
} from "./capabilities";
import { AntigravityHeadlessClient } from "./headless-client";

export class AntigravityAdapter implements ExternalAgentAdapter {
	readonly provider = "antigravity" as const;
	private readonly acp: AntigravityAcpClient;
	private readonly headless: AntigravityHeadlessClient;
	private readonly onceSessions = new Map<string, AgentSession>();
	private cachedCapabilities: AgentCapabilities = DEFAULT_ANTIGRAVITY_CAPABILITIES;

	constructor(private readonly binaryPath = "agy") {
		this.acp = new AntigravityAcpClient(binaryPath);
		this.headless = new AntigravityHeadlessClient(binaryPath);
	}

	detectAvailability(): Promise<AgentAvailability> {
		return detectAntigravityAvailability(this.binaryPath);
	}

	async getVersion(): Promise<string | null> {
		const av = await this.detectAvailability();
		return av.available ? (av.version ?? null) : null;
	}

	async getCapabilities(): Promise<AgentCapabilities> {
		return this.cachedCapabilities;
	}

	listModels(): Promise<string[]> {
		return listAntigravityModels(this.binaryPath);
	}

	async createSession(options: CreateSessionOptions): Promise<AgentSession> {
		const transport = options.transport === "auto" || !options.transport ? "acp" : options.transport;

		if (transport === "acp") {
			const res = await this.acp.createOrResumeSession({
				role: options.role,
				workspaceRoot: options.workspaceRoot,
				additionalDirectories: options.additionalDirectories,
				model: options.model,
				readOnly: options.readOnly,
				permissionBroker: options.permissionBroker,
				onEvent: options.onEvent,
			});
			this.cachedCapabilities = {
				...DEFAULT_ANTIGRAVITY_CAPABILITIES,
				...res.capabilities,
				supportsHeadlessStream: true,
				supportsHeadlessOnce: true,
				supportsJsonSchema: true,
			};
			return res.session;
		}

		if (transport === "headless-stream") {
			return this.headless.createStreamSession({
				role: options.role,
				workspaceRoot: options.workspaceRoot,
				model: options.model,
				readOnly: options.readOnly,
			});
		}

		if (transport === "headless-once") {
			const now = new Date().toISOString();
			const session: AgentSession = {
				sessionId: `agy-once-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
				provider: "antigravity",
				role: options.role,
				transport: "headless-once",
				workspaceRoot: options.workspaceRoot,
				modelRequested: options.model ?? null,
				modelEffective: options.model ?? null,
				status: "ready",
				resumable: false,
				createdAt: now,
				lastActiveAt: now,
			};
			this.onceSessions.set(session.sessionId, session);
			return session;
		}

		throw new ExecutionError("UNSUPPORTED_CAPABILITY", `Unknown Antigravity transport '${transport}'`, {
			provider: "antigravity",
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
				readOnly: options.readOnly,
				resumeSessionId: options.sessionId,
				permissionBroker: options.permissionBroker,
				onEvent: options.onEvent,
			});
			return res.session;
		}
		if (transport === "headless-stream") {
			return this.headless.createStreamSession({
				role: options.role,
				workspaceRoot: options.workspaceRoot,
				model: options.model,
				readOnly: options.readOnly,
				resumeSessionId: options.sessionId,
			});
		}
		throw new ExecutionError("UNSUPPORTED_CAPABILITY", `Transport '${transport}' does not support resume`, {
			provider: "antigravity",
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
		if (session.transport === "headless-stream") {
			return this.headless.sendStreamPrompt(session.sessionId, task, options);
		}
		if (session.transport === "headless-once") {
			return this.headless.runOnce(session, task, options);
		}
		throw new ExecutionError("UNSUPPORTED_CAPABILITY", `Unsupported transport '${session.transport}'`, {
			provider: "antigravity",
		});
	}

	async cancelTurn(sessionId: string, _reason?: CancellationReason): Promise<void> {
		if (this.acp.getSession(sessionId)) {
			await this.acp.cancelTurn(sessionId);
		}
	}

	async closeSession(sessionId: string): Promise<void> {
		await this.acp.closeSession(sessionId);
		await this.headless.closeSession(sessionId);
		this.onceSessions.delete(sessionId);
	}

	getSessionStatus(sessionId: string): AgentSession | undefined {
		return (
			this.acp.getSession(sessionId) ??
			this.headless.getSession(sessionId) ??
			this.onceSessions.get(sessionId)
		);
	}

	async dispose(): Promise<void> {
		await this.acp.disposeAll();
		await this.headless.disposeAll();
		this.onceSessions.clear();
	}
}
