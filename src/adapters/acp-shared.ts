import type { PermissionBroker } from "../security/permissions";
import { JsonRpcClient, JsonRpcRemoteError } from "../transport/jsonrpc";
import { ManagedProcess } from "../transport/process";
import {
	ExecutionError,
	type AgentCapabilities,
	type AgentEvent,
	type AgentProvider,
	type AgentRole,
	type PermissionRequest,
} from "./contracts";

export interface AcpInitializeResult {
	protocolVersion: number;
	agentCapabilities?: Record<string, unknown>;
	agentInfo?: { name?: string; version?: string };
	authMethods?: Array<{ id: string; name: string; description?: string }>;
}

export interface AcpConfigOption {
	id: string;
	name?: string;
	category?: string;
	currentValue?: string;
	options?: Array<{ value: string; name?: string }>;
}

export interface AcpSessionNewResult {
	sessionId: string;
	models?: { currentModelId?: string; availableModels?: Array<{ modelId: string; name?: string }> };
	modes?: { currentModeId?: string; availableModes?: Array<{ id: string; name?: string }> };
	configOptions?: AcpConfigOption[];
	_meta?: Record<string, unknown>;
}

export function extractEffectiveModel(res: AcpSessionNewResult): string | null {
	if (res.models?.currentModelId) return res.models.currentModelId;
	const modelOpt = res.configOptions?.find((c) => c.id === "model" || c.category === "model");
	return modelOpt?.currentValue ?? null;
}

export interface AcpPromptResult {
	stopReason?: string;
	usage?: { inputTokens?: number; outputTokens?: number };
}

export function classifyRemoteError(
	provider: AgentProvider,
	err: unknown,
): ExecutionError {
	if (err instanceof ExecutionError) return err;
	const msg = err instanceof Error ? err.message : String(err);
	const lower = msg.toLowerCase();

	if (lower.includes("auth") || lower.includes("login") || lower.includes("unauthorized") || lower.includes("unauthenticated")) {
		return new ExecutionError("AUTH_REQUIRED", msg, { provider, retryable: false, cause: err });
	}
	if (lower.includes("quota") || lower.includes("rate limit") || lower.includes("429") || lower.includes("resource_exhausted")) {
		return new ExecutionError("QUOTA_EXCEEDED", msg, { provider, retryable: true, retryAfterMs: 15_000, cause: err });
	}
	if (lower.includes("policy") || lower.includes("forbidden") || lower.includes("403") || lower.includes("suspended")) {
		return new ExecutionError("POLICY_DENIED", msg, { provider, retryable: false, cause: err });
	}
	if (lower.includes("timed out") || lower.includes("timeout")) {
		return new ExecutionError("TIMEOUT", msg, { provider, retryable: true, cause: err });
	}
	if (lower.includes("aborted") || lower.includes("cancelled")) {
		return new ExecutionError("CANCELLED", msg, { provider, retryable: false, cause: err });
	}
	if (err instanceof JsonRpcRemoteError) {
		return new ExecutionError("PROTOCOL_ERROR", `${err.message} (code ${err.code})`, {
			provider,
			retryable: false,
			cause: err,
		});
	}
	return new ExecutionError("PROTOCOL_ERROR", msg, { provider, retryable: false, cause: err });
}

export function mapAcpSessionUpdate(
	sessionId: string,
	params: unknown,
): AgentEvent[] {
	if (typeof params !== "object" || params === null) return [];
	const record = params as Record<string, unknown>;
	const update = (record.update as Record<string, unknown> | undefined) ?? record;
	const updateType = String(update.sessionUpdate ?? update.type ?? "");
	const events: AgentEvent[] = [];

	if (updateType === "agent_message_chunk" || updateType === "message_chunk") {
		const content = update.content as Record<string, unknown> | undefined;
		const text = typeof content?.text === "string" ? content.text : typeof update.text === "string" ? update.text : "";
		if (text) events.push({ type: "text_delta", sessionId, text });
	} else if (updateType === "agent_thought_chunk" || updateType === "thought_chunk") {
		const content = update.content as Record<string, unknown> | undefined;
		const text = typeof content?.text === "string" ? content.text : typeof update.text === "string" ? update.text : "";
		if (text) events.push({ type: "thought_delta", sessionId, text });
	} else if (updateType === "tool_call" || updateType === "tool_call_update") {
		const toolCallId = String(update.toolCallId ?? update.id ?? "tool");
		const title = String(update.title ?? update.name ?? "tool_call");
		const rawStatus = String(update.status ?? "in_progress");
		const status =
			rawStatus === "completed" || rawStatus === "failed" || rawStatus === "pending"
				? rawStatus
				: "in_progress";
		events.push({
			type: "tool_call",
			sessionId,
			toolCallId,
			title,
			status,
			raw: update,
		});
	}

	return events;
}

export class AcpConnection {
	readonly proc: ManagedProcess;
	readonly rpc: JsonRpcClient;
	private initialized?: AcpInitializeResult;

	constructor(
		private readonly provider: AgentProvider,
		command: string,
		args: string[],
		cwd: string,
		private readonly permissionBroker: PermissionBroker,
		private readonly role: AgentRole,
		private readonly onNotification?: (method: string, params: unknown) => void,
	) {
		this.proc = new ManagedProcess({
			command,
			args,
			cwd,
		});
		this.rpc = new JsonRpcClient(this.proc);

		this.rpc.setServerRequestHandler(async (method, params) => {
			if (method === "session/request_permission") {
				return this.handlePermissionRequest(params);
			}
			throw new JsonRpcRemoteError(-32601, `Unsupported client method: ${method}`);
		});

		this.rpc.onNotification((method, params) => {
			this.onNotification?.(method, params);
		});
	}

	async initialize(timeoutMs = 15_000): Promise<AcpInitializeResult> {
		if (this.initialized) return this.initialized;
		try {
			const res = await this.rpc.request<AcpInitializeResult>(
				"initialize",
				{
					protocolVersion: 1,
					clientInfo: { name: "omp-agent-orchestrator", version: "0.1.0" },
					clientCapabilities: {
						fs: { readTextFile: false, writeTextFile: false },
						terminal: false,
					},
				},
				{ timeoutMs },
			);
			this.initialized = res;
			return res;
		} catch (err) {
			throw classifyRemoteError(this.provider, err);
		}
	}

	parseCapabilities(init: AcpInitializeResult): AgentCapabilities {
		const raw = init.agentCapabilities ?? {};
		const sessionCaps = (raw.sessionCapabilities ?? raw.session_capabilities ?? {}) as Record<string, unknown>;
		return {
			supportsAcp: true,
			supportsHeadlessStream: false,
			supportsHeadlessOnce: false,
			supportsSessionResume: Boolean(raw.loadSession || raw.load_session || sessionCaps.resume || sessionCaps.load),
			supportsSessionClose: Boolean(sessionCaps.close),
			supportsModelSelection: true,
			supportsStreamingEvents: true,
			supportsPermissionRequests: true,
			supportsCancellation: true,
			supportsJsonSchema: false,
			readOnlyEnforceable: false,
			protocolVersion: init.protocolVersion,
			rawCapabilities: raw,
		};
	}

	async newSession(params: {
		cwd: string;
		additionalDirectories?: string[];
		model?: string | null;
	}): Promise<AcpSessionNewResult> {
		try {
			return await this.rpc.request<AcpSessionNewResult>(
				"session/new",
				{
					cwd: params.cwd,
					mcpServers: [],
					...(params.additionalDirectories?.length ? { additionalDirectories: params.additionalDirectories } : {}),
				},
				{ timeoutMs: 30_000 },
			);
		} catch (err) {
			throw classifyRemoteError(this.provider, err);
		}
	}

	async setMode(sessionId: string, modeId: string): Promise<void> {
		try {
			await this.rpc.request("session/set_mode", { sessionId, modeId }, { timeoutMs: 5000 });
		} catch {
			// Best effort: older/mock servers may not implement session/set_mode.
		}
	}

	async setConfigOption(sessionId: string, configId: string, value: string): Promise<void> {
		try {
			await this.rpc.request(
				"session/set_config_option",
				{ sessionId, configId, value },
				{ timeoutMs: 5000 },
			);
		} catch {
			// Best effort: older/mock servers may not implement session/set_config_option.
		}
	}

	async loadSession(params: { sessionId: string; cwd: string }): Promise<AcpSessionNewResult> {
		try {
			return await this.rpc.request<AcpSessionNewResult>("session/load", {
				sessionId: params.sessionId,
				cwd: params.cwd,
				mcpServers: [],
			});
		} catch (err) {
			throw classifyRemoteError(this.provider, err);
		}
	}

	async prompt(
		sessionId: string,
		text: string,
		options: { timeoutMs?: number; signal?: AbortSignal } = {},
	): Promise<AcpPromptResult> {
		try {
			return await this.rpc.request<AcpPromptResult>(
				"session/prompt",
				{
					sessionId,
					prompt: [{ type: "text", text }],
				},
				options,
			);
		} catch (err) {
			throw classifyRemoteError(this.provider, err);
		}
	}

	async cancel(sessionId: string): Promise<void> {
		await this.rpc.notify("session/cancel", { sessionId });
	}

	async closeSession(sessionId: string): Promise<void> {
		try {
			if (this.proc.isRunning) {
				await this.rpc.request("session/close", { sessionId }, { timeoutMs: 3000 });
			}
		} catch {
			// Best effort on close.
		}
	}

	async dispose(): Promise<void> {
		await this.rpc.close();
	}

	private async handlePermissionRequest(params: unknown): Promise<unknown> {
		const p = (typeof params === "object" && params !== null ? params : {}) as Record<string, unknown>;
		const sessionId = String(p.sessionId ?? "");
		const toolCall = (p.toolCall as Record<string, unknown> | undefined) ?? {};
		const rawOptions = Array.isArray(p.options) ? p.options : [];

		const request: PermissionRequest = {
			requestId: `perm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
			sessionId,
			provider: this.provider,
			role: this.role,
			title: String(toolCall.title ?? "External agent requests permission"),
			description: typeof toolCall.kind === "string" ? toolCall.kind : undefined,
			options: rawOptions.map((opt) => {
				const o = opt as Record<string, unknown>;
				return {
					optionId: String(o.optionId ?? ""),
					name: String(o.name ?? "Option"),
					kind: String(o.kind ?? "unknown"),
				};
			}),
			raw: p,
		};

		const decision = await this.permissionBroker.requestPermission(request);
		if (decision.outcome === "selected" && decision.optionId) {
			return { outcome: { outcome: "selected", optionId: decision.optionId } };
		}
		return { outcome: { outcome: "cancelled" } };
	}
}
