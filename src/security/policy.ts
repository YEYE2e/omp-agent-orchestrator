import type { OrchestratorConfig } from "../config/schema";
import { isPathInsideWorkspace, isProtectedPath } from "./validation";

export interface PolicyCheckResult {
	allowed: boolean;
	requiresApproval: boolean;
	reason?: string;
}

export class SecurityPolicy {
	constructor(private readonly config: OrchestratorConfig) {}

	checkPathAccess(workspaceRoot: string, candidatePath: string, mode: "read" | "write"): PolicyCheckResult {
		const boundary = isPathInsideWorkspace(workspaceRoot, candidatePath);
		if (!boundary.valid) {
			return {
				allowed: false,
				requiresApproval: false,
				reason: boundary.reason,
			};
		}

		if (isProtectedPath(candidatePath)) {
			if (mode === "write") {
				return {
					allowed: false,
					requiresApproval: false,
					reason: `Write to protected path denied: ${candidatePath}`,
				};
			}
			return {
				allowed: false,
				requiresApproval: true,
				reason: `Read access to sensitive path requires explicit approval: ${candidatePath}`,
			};
		}

		return { allowed: true, requiresApproval: false };
	}

	shouldAllowAutoApprove(): boolean {
		return false;
	}

	canRunDangerousOperations(): boolean {
		return this.config.security.allowDangerousOperations === true;
	}
}
