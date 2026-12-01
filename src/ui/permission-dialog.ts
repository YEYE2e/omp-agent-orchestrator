import type { PermissionDecision, PermissionRequest } from "../adapters/contracts";
import type { OmpExtensionUIContext } from "../extension/omp-types";

export async function promptOmpPermission(
	ui: OmpExtensionUIContext | undefined,
	request: PermissionRequest,
): Promise<PermissionDecision> {
	if (!ui) {
		return { outcome: "denied", reason: "No OMP UI context available" };
	}

	const summary = `[${request.provider}/${request.role}] ${request.title}${
		request.description ? ` (${request.description})` : ""
	}`;

	if (ui.approve) {
		const answer = await ui.approve({
			full: summary,
			compact: request.title,
		});
		if (answer === "once" || answer === "session" || typeof answer === "object") {
			const allowOption =
				request.options.find((o) => o.kind.startsWith("allow")) ?? request.options[0];
			return allowOption
				? { outcome: "selected", optionId: allowOption.optionId }
				: { outcome: "denied", reason: "No allow option provided by agent" };
		}
		return { outcome: "denied", reason: "Denied by user in OMP approval dialog" };
	}

	const labels = request.options.map((o) => o.name);
	const chosen = await ui.select(summary, labels);
	if (!chosen) {
		return { outcome: "cancelled", reason: "User cancelled permission prompt" };
	}
	const matched = request.options.find((o) => o.name === chosen);
	if (!matched || matched.kind.startsWith("reject")) {
		return { outcome: "denied", reason: `User selected '${chosen}'` };
	}
	return { outcome: "selected", optionId: matched.optionId };
}
