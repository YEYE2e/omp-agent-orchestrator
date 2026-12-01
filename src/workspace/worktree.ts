import * as fs from "node:fs";
import * as path from "node:path";
import { runOneShotProcess } from "../transport/process";
import { inspectGitRepository } from "./git";

export interface ManagedWorktree {
	workflowId: string;
	taskId?: string;
	branchName: string;
	worktreePath: string;
	baseCommit: string;
}

export async function createManagedWorktree(options: {
	repoRoot: string;
	worktreeRootDir: string;
	workflowId: string;
	taskId?: string;
	baseCommit: string;
}): Promise<ManagedWorktree> {
	const safeWf = options.workflowId.replace(/[^a-zA-Z0-9_-]/g, "-");
	const suffix = options.taskId ? `-${options.taskId.replace(/[^a-zA-Z0-9_-]/g, "-")}` : "";
	const branchName = `orch/${safeWf}${suffix}-${Date.now().toString(36)}`;

	const baseDir = path.isAbsolute(options.worktreeRootDir)
		? options.worktreeRootDir
		: path.join(options.repoRoot, options.worktreeRootDir);
	fs.mkdirSync(baseDir, { recursive: true });

	const worktreePath = path.join(baseDir, `${safeWf}${suffix}`);
	const res = await runOneShotProcess({
		command: "git",
		args: ["worktree", "add", "-b", branchName, worktreePath, options.baseCommit],
		cwd: options.repoRoot,
		timeoutMs: 20_000,
	});

	if (res.code !== 0) {
		throw new Error(`Failed to create git worktree at ${worktreePath}: ${res.stderr.trim()}`);
	}

	return {
		workflowId: options.workflowId,
		taskId: options.taskId,
		branchName,
		worktreePath,
		baseCommit: options.baseCommit,
	};
}

export async function removeManagedWorktreeIfClean(options: {
	repoRoot: string;
	worktreePath: string;
	forceAuthorized?: boolean;
}): Promise<{ removed: boolean; reason?: string }> {
	if (!fs.existsSync(options.worktreePath)) {
		return { removed: true };
	}

	const status = await inspectGitRepository(options.worktreePath);
	if (status.isDirty && !options.forceAuthorized) {
		return {
			removed: false,
			reason: `Worktree ${options.worktreePath} has uncommitted changes; preserving user/agent work.`,
		};
	}

	const args = ["worktree", "remove", options.worktreePath];
	if (options.forceAuthorized) args.push("--force");

	const res = await runOneShotProcess({
		command: "git",
		args,
		cwd: options.repoRoot,
		timeoutMs: 15_000,
	});

	if (res.code !== 0) {
		return { removed: false, reason: res.stderr.trim() };
	}
	return { removed: true };
}
