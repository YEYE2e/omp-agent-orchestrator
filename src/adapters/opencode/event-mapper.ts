import { ExecutionError, type AgentEvent } from "../contracts";

export function mapOpenCodeJsonEvent(
	sessionId: string,
	raw: unknown,
): { events: AgentEvent[]; textPart?: string; isError?: boolean; errorMessage?: string } {
	if (typeof raw !== "object" || raw === null) return { events: [] };
	const msg = raw as Record<string, unknown>;
	const type = String(msg.type ?? "");
	const events: AgentEvent[] = [];

	if (type === "text" || type === "assistant_message" || type === "message") {
		const part = (msg.part as Record<string, unknown> | undefined) ?? msg;
		const text = typeof part.text === "string" ? part.text : typeof msg.content === "string" ? msg.content : "";
		if (text) {
			events.push({ type: "text_delta", sessionId, text });
			return { events, textPart: text };
		}
	}

	if (type === "tool_use" || type === "tool_call") {
		const part = (msg.part as Record<string, unknown> | undefined) ?? msg;
		events.push({
			type: "tool_call",
			sessionId,
			toolCallId: String(part.callID ?? part.id ?? "tool"),
			title: String(part.tool ?? part.name ?? "opencode_tool"),
			status: part.state === "completed" ? "completed" : "in_progress",
			raw: msg,
		});
		return { events };
	}

	if (type === "error") {
		const errObj = (msg.error as Record<string, unknown> | undefined) ?? msg;
		const errText = String(errObj.message ?? errObj.error ?? "OpenCode execution error");
		events.push({
			type: "error",
			sessionId,
			error: new ExecutionError("PROCESS_EXITED", errText, { provider: "opencode" }),
		});
		return { events, isError: true, errorMessage: errText };
	}

	return { events };
}
