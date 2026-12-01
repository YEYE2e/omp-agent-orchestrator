import type { PermissionDecision, PermissionRequest } from "../adapters/contracts";
import type { PermissionMode } from "../config/schema";

export interface PermissionBroker {
	requestPermission(request: PermissionRequest, signal?: AbortSignal): Promise<PermissionDecision>;
}

/**
 * Conservative default broker: never auto-approves. If no interactive handler
 * is attached (or permissionMode is strict-deny), denies safely.
 */
export class DefaultPermissionBroker implements PermissionBroker {
	constructor(
		private readonly mode: PermissionMode,
		private readonly interactiveHandler?: (
			request: PermissionRequest,
			signal?: AbortSignal,
		) => Promise<PermissionDecision>,
	) {}

	async requestPermission(request: PermissionRequest, signal?: AbortSignal): Promise<PermissionDecision> {
		if (this.mode === "strict-deny" || !this.interactiveHandler) {
			return {
				outcome: "denied",
				reason:
					this.mode === "strict-deny"
						? "Denied by strict-deny security policy"
						: "No interactive approval UI available; refusing automatic approval",
			};
		}
		return this.interactiveHandler(request, signal);
	}
}
