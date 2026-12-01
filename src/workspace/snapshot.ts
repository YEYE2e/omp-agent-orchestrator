import { inspectGitRepository, type GitRepoStatus } from "./git";

export interface WorkspaceSnapshot {
	capturedAt: string;
	git: GitRepoStatus;
}

export async function captureWorkspaceSnapshot(cwd: string): Promise<WorkspaceSnapshot> {
	const git = await inspectGitRepository(cwd);
	return {
		capturedAt: new Date().toISOString(),
		git,
	};
}
