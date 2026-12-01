import { ExecutionError } from "../adapters/contracts";
import { inspectGitRepository } from "./git";

export interface WorkspaceDirtySignature {
	isGitRepo: boolean;
	entries: string[];
}

export async function captureDirtySignature(cwd: string): Promise<WorkspaceDirtySignature> {
	const status = await inspectGitRepository(cwd);
	if (!status.isGitRepo) {
		return { isGitRepo: false, entries: [] };
	}
	const entries = [
		...status.stagedFiles.map((f) => `S:${f}`),
		...status.unstagedFiles.map((f) => `U:${f}`),
		...status.untrackedFiles.map((f) => `?:${f}`),
	].sort();
	return { isGitRepo: true, entries };
}

/**
 * Verifies that a read-only agent turn (coordinator/reviewer) did not introduce
 * any new file modifications or untracked files in the workspace.
 */
export async function assertWorkspaceUnmodified(
	cwd: string,
	before: WorkspaceDirtySignature,
	roleLabel: string,
): Promise<void> {
	if (!before.isGitRepo) return;
	const after = await captureDirtySignature(cwd);
	const beforeSet = new Set(before.entries);
	const unexpected = after.entries.filter((e) => !beforeSet.has(e));
	if (unexpected.length > 0) {
		throw new ExecutionError(
			"POLICY_DENIED",
			`Read-only violation: ${roleLabel} modified workspace files (${unexpected.join(", ")})`,
			{ retryable: false },
		);
	}
}
