import { ExecutionError, type AgentEvent } from "../contracts";

export function mapAntigravityHeadlessEvent(
	sessionId: string,
	raw: unknown,
): { events: AgentEvent[]; conversationId?: string; finalText?: string; isError?: boolean; errorMessage?: string } {
	if (typeof raw !== "object" || raw === null) {
		return { events: [] };
	}
	const msg = raw as Record<string, unknown>;
	const type = String(msg.type ?? "");
	const events: AgentEvent[] = [];

	if (type === "init") {
		const convId = typeof msg.session_id === "string"
			? msg.session_id
			: typeof msg.conversation_id === "string"
				? msg.conversation_id
				: undefined;
		events.push({ type: "session_ready", sessionId: convId ?? sessionId });
		return { events, conversationId: convId };
	}

	if (type === "step_update" || type === "assistant" || type === "message") {
		const text =
			typeof msg.text === "string"
				? msg.text
				: typeof msg.content === "string"
					? msg.content
					: "";
		if (text) {
			events.push({ type: "text_delta", sessionId, text });
		}
		if (typeof msg.tool === "string" || typeof msg.tool_name === "string") {
			events.push({
				type: "tool_call",
				sessionId,
				toolCallId: String(msg.tool_call_id ?? "tool"),
				title: String(msg.tool ?? msg.tool_name),
				status: msg.status === "completed" ? "completed" : msg.status === "failed" ? "failed" : "in_progress",
				raw: msg,
			});
		}
		return { events };
	}

	if (type === "result") {
		const status = String(msg.status ?? msg.subtype ?? "");
		const isError = Boolean(msg.is_error) || status === "error" || status === "failed";
		const resultText = typeof msg.result === "string" ? msg.result : typeof msg.text === "string" ? msg.text : "";
		if (isError) {
			const errorMsg = typeof msg.error === "string" ? msg.error : resultText || "Antigravity headless turn failed";
			events.push({
				type: "error",
				sessionId,
				error: new ExecutionError("PROCESS_EXITED", errorMsg, { provider: "antigravity" }),
			});
			return { events, isError: true, errorMessage: errorMsg, finalText: resultText };
		}
		events.push({ type: "turn_completed", sessionId, stopReason: status || "end_turn" });
		return { events, finalText: resultText, isError: false };
	}

	return { events };
}
