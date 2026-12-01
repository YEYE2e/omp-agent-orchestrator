import type { PermissionBroker } from "../security/permissions";
import type { CancellationReason } from "../transport/cancellation";

export type AgentProvider = "antigravity" | "opencode" | "codex";
export type AgentRole = "coordinator" | "implementer" | "reviewer";

export type ExecutionErrorCode =
	| "NOT_INSTALLED"
	| "AUTH_REQUIRED"
	| "QUOTA_EXCEEDED"
	| "POLICY_DENIED"
	| "TIMEOUT"
	| "CANCELLED"
	| "PROTOCOL_ERROR"
	| "UNSUPPORTED_CAPABILITY"
	| "PROCESS_EXITED"
	| "INVALID_OUTPUT";

export class ExecutionError extends Error {
	constructor(
		public readonly code: ExecutionErrorCode,
		message: string,
		public readonly options: {
			provider?: AgentProvider;
			retryable?: boolean;
			retryAfterMs?: number;
			cause?: unknown;
		} = {},
	) {
		super(message);
		this.name = "ExecutionError";
	}

	get retryable(): boolean {
		return this.options.retryable ?? false;
	}

	get retryAfterMs(): number | undefined {
		return this.options.retryAfterMs;
	}
}

export interface AgentCapabilities {
	supportsAcp: boolean;
	supportsHeadlessStream: boolean;
	supportsHeadlessOnce: boolean;
	supportsSessionResume: boolean;
	supportsSessionClose: boolean;
	supportsModelSelection: boolean;
	supportsStreamingEvents: boolean;
	supportsPermissionRequests: boolean;
	supportsCancellation: boolean;
	supportsJsonSchema: boolean;
	readOnlyEnforceable: boolean;
	protocolVersion?: number;
	rawCapabilities?: Record<string, unknown>;
}

export interface AgentAvailability {
	available: boolean;
	binaryPath?: string;
	version?: string;
	reason?: string;
}

export interface AgentSession {
	sessionId: string;
	provider: AgentProvider;
	role: AgentRole;
	transport: string;
	workspaceRoot: string;
	modelRequested: string | null;
	modelEffective: string | null;
	status: "initializing" | "ready" | "running" | "closed" | "failed";
	resumable: boolean;
	createdAt: string;
	lastActiveAt: string;
}

export interface AgentTask {
	taskId: string;
	prompt: string;
	workspaceRoot: string;
	additionalDirectories?: string[];
	model?: string | null;
	agent?: string | null;
	readOnly?: boolean;
	jsonSchema?: Record<string, unknown>;
	timeoutMs?: number;
}

export type AgentEvent =
	| {
			type: "session_ready";
			sessionId: string;
			modelEffective?: string | null;
	  }
	| {
			type: "text_delta";
			sessionId: string;
			text: string;
	  }
	| {
			type: "thought_delta";
			sessionId: string;
			text: string;
	  }
	| {
			type: "tool_call";
			sessionId: string;
			toolCallId: string;
			title: string;
			status: "pending" | "in_progress" | "completed" | "failed";
			raw?: Record<string, unknown>;
	  }
	| {
			type: "permission_requested";
			sessionId: string;
			request: PermissionRequest;
	  }
	| {
			type: "error";
			sessionId: string;
			error: ExecutionError;
	  }
	| {
			type: "turn_completed";
			sessionId: string;
			stopReason: string;
	  };

export interface PermissionRequest {
	requestId: string;
	sessionId: string;
	provider: AgentProvider;
	role: AgentRole;
	title: string;
	description?: string;
	options: Array<{
		optionId: string;
		name: string;
		kind: "allow_once" | "allow_always" | "reject_once" | "reject_always" | string;
	}>;
	raw?: Record<string, unknown>;
}

export interface PermissionDecision {
	outcome: "selected" | "denied" | "cancelled";
	optionId?: string;
	reason?: string;
}

export interface AgentResult {
	sessionId: string;
	provider: AgentProvider;
	role: AgentRole;
	transport: string;
	status: "completed" | "cancelled" | "failed";
	stopReason: string;
	outputText: string;
	structuredOutput?: unknown;
	modelEffective: string | null;
	tokens?: {
		inputTokens: number | null;
		outputTokens: number | null;
	};
	durationMs: number;
	error?: ExecutionError;
}

export interface CreateSessionOptions {
	role: AgentRole;
	workspaceRoot: string;
	additionalDirectories?: string[];
	model?: string | null;
	agent?: string | null;
	readOnly?: boolean;
	transport?: string;
	permissionBroker: PermissionBroker;
	onEvent?: (event: AgentEvent) => void;
	signal?: AbortSignal;
}

export interface ResumeSessionOptions extends CreateSessionOptions {
	sessionId: string;
}

export interface ExternalAgentAdapter {
	readonly provider: AgentProvider;

	detectAvailability(): Promise<AgentAvailability>;
	getVersion(): Promise<string | null>;
	getCapabilities(): Promise<AgentCapabilities>;
	listModels(): Promise<string[]>;

	createSession(options: CreateSessionOptions): Promise<AgentSession>;
	resumeSession(options: ResumeSessionOptions): Promise<AgentSession>;
	sendPrompt(
		session: AgentSession,
		task: AgentTask,
		options?: {
			onEvent?: (event: AgentEvent) => void;
			signal?: AbortSignal;
		},
	): Promise<AgentResult>;
	cancelTurn(sessionId: string, reason?: CancellationReason): Promise<void>;
	closeSession(sessionId: string): Promise<void>;
	getSessionStatus(sessionId: string): AgentSession | undefined;
	dispose(): Promise<void>;
}
