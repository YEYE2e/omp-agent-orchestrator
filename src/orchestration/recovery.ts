import * as fs from "node:fs";
import type { PersistedWorkflowSnapshot } from "../sessions/persistence";
import { inspectGitRepository } from "../workspace/git";

export interface RecoveryReport {
	workflowId: string;
	previousState: string;
	canResume: boolean;
	reason: string;
	worktreeExists: boolean;
	gitDirty: boolean;
}

export async function reconcileWorkflowOnStartup(
	snapshot: PersistedWorkflowSnapshot,
	workspaceRoot: string,
): Promise<RecoveryReport> {
	const targetDir = snapshot.worktreePath ?? workspaceRoot;
	const worktreeExists = snapshot.worktreePath ? fs.existsSync(snapshot.worktreePath) : true;
	if (!worktreeExists) {
		return {
			workflowId: snapshot.workflowId,
			previousState: snapshot.state,
			canResume: false,
			reason: `Managed worktree '${snapshot.worktreePath}' was deleted externally.`,
			worktreeExists: false,
			gitDirty: false,
		};
	}

	const git = await inspectGitRepository(targetDir);
	if (git.activeOperation) {
		return {
			workflowId: snapshot.workflowId,
			previousState: snapshot.state,
			canResume: false,
			reason: `Git repository has an active '${git.activeOperation}' operation; manual reconciliation required.`,
			worktreeExists: true,
			gitDirty: git.isDirty,
		};
	}

	const terminalStates = new Set(["COMPLETED", "CANCELLED", "FAILED"]);
	return {
		workflowId: snapshot.workflowId,
		previousState: snapshot.state,
		canResume: !terminalStates.has(snapshot.state),
		reason: terminalStates.has(snapshot.state)
			? `Workflow already in terminal state ${snapshot.state}.`
			: `Workflow can be resumed from ${snapshot.state}.`,
		worktreeExists: true,
		gitDirty: git.isDirty,
	};
}
