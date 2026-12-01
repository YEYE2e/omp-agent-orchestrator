import type { WorkflowContextView } from "../orchestration/engine";

export function formatStatusBadge(view: WorkflowContextView, extensionMode: "native" | "external-agent"): string {
	const modeLabel = extensionMode === "external-agent" ? "EXT:AGY" : "NATIVE";
	if (view.state === "IDLE") {
		return `orch[${modeLabel}:IDLE]`;
	}
	return `orch[${modeLabel}:${view.mode.toUpperCase()}:${view.state}]`;
}
