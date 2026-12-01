import type { OmpExtensionAPI } from "../extension/omp-types";

export const ORCH_MESSAGE_TYPES = [
	"orch-coordinator",
	"orch-implementer",
	"orch-reviewer",
	"orch-controller",
	"orch-error",
] as const;

export function registerOrchMessageRenderers(pi: OmpExtensionAPI): void {
	if (!pi.registerMessageRenderer) return;
	for (const customType of ORCH_MESSAGE_TYPES) {
		pi.registerMessageRenderer(customType, (message) => {
			return {
				text: typeof message.content === "string" ? message.content : JSON.stringify(message.content),
			};
		});
	}
}
