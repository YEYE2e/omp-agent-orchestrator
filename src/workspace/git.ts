import * as fs from "node:fs";
import * as path from "node:path";
import { runOneShotProcess } from "../transport/process";

export interface GitRepoStatus {
	isGitRepo: boolean;
	repoRoot: string;
	currentBranch: string | null;
	baseCommit: string | null;
	isDirty: boolean;
	stagedFiles: string[];
	unstagedFiles: string[];
	untrackedFiles: string[];
	activeOperation: "merge" | "rebase" | "cherry-pick" | null;
	existingWorktrees: string[];
}

async function runGit(cwd: string, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
	return runOneShotProcess({
		command: "git",
		args,
		cwd,
		timeoutMs: 15_000,
	});
}

export async function inspectGitRepository(cwd: string): Promise<GitRepoStatus> {
	const rootRes = await runGit(cwd, ["rev-parse", "--show-toplevel"]);
	if (rootRes.code !== 0) {
		return {
			isGitRepo: false,
			repoRoot: path.resolve(cwd),
			currentBranch: null,
			baseCommit: null,
			isDirty: false,
			stagedFiles: [],
			unstagedFiles: [],
			untrackedFiles: [],
			activeOperation: null,
			existingWorktrees: [],
		};
	}

	const repoRoot = rootRes.stdout.trim();
	const [branchRes, headRes, statusRes, wtRes] = await Promise.all([
		runGit(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]),
		runGit(repoRoot, ["rev-parse", "HEAD"]),
		runGit(repoRoot, ["status", "--porcelain"]),
		runGit(repoRoot, ["worktree", "list", "--porcelain"]),
	]);

	const currentBranch = branchRes.code === 0 ? branchRes.stdout.trim() : null;
	const baseCommit = headRes.code === 0 ? headRes.stdout.trim() : null;

	const stagedFiles: string[] = [];
	const unstagedFiles: string[] = [];
	const untrackedFiles: string[] = [];

	for (const line of statusRes.stdout.split(/\r?\n/)) {
		if (line.length < 4) continue;
		const x = line[0]!;
		const y = line[1]!;
		const file = line.slice(3).trim();
		if (x === "?" && y === "?") {
			untrackedFiles.push(file);
		} else {
			if (x !== " " && x !== "?") stagedFiles.push(file);
			if (y !== " " && y !== "?") unstagedFiles.push(file);
		}
	}

	const gitDir = path.join(repoRoot, ".git");
	let activeOperation: GitRepoStatus["activeOperation"] = null;
	if (fs.existsSync(path.join(gitDir, "MERGE_HEAD"))) activeOperation = "merge";
	else if (fs.existsSync(path.join(gitDir, "rebase-merge")) || fs.existsSync(path.join(gitDir, "rebase-apply")))
		activeOperation = "rebase";
	else if (fs.existsSync(path.join(gitDir, "CHERRY_PICK_HEAD"))) activeOperation = "cherry-pick";

	const existingWorktrees = wtRes.stdout
		.split(/\r?\n/)
		.filter((l) => l.startsWith("worktree "))
		.map((l) => l.slice("worktree ".length).trim());

	return {
		isGitRepo: true,
		repoRoot,
		currentBranch,
		baseCommit,
		isDirty: stagedFiles.length > 0 || unstagedFiles.length > 0 || untrackedFiles.length > 0,
		stagedFiles,
		unstagedFiles,
		untrackedFiles,
		activeOperation,
		existingWorktrees,
	};
}

export async function getGitDiff(cwd: string, baseCommit?: string): Promise<string> {
	const args = baseCommit ? ["diff", baseCommit] : ["diff"];
	const res = await runGit(cwd, args);
	let diff = res.code === 0 ? res.stdout : "";

	// Include newly created untracked files so the reviewer inspects them as well.
	const untrackedRes = await runGit(cwd, ["ls-files", "--others", "--exclude-standard"]);
	if (untrackedRes.code === 0) {
		const untracked = untrackedRes.stdout
			.split(/\r?\n/)
			.map((l) => l.trim())
			.filter(Boolean)
			.slice(0, 20);
		for (const relPath of untracked) {
			const fullPath = path.join(cwd, relPath);
			try {
				const stat = fs.statSync(fullPath);
				if (stat.isFile() && stat.size <= 32_768) {
					const content = fs.readFileSync(fullPath, "utf8");
					diff += `\n--- /dev/null\n+++ b/${relPath}\n${content
						.split(/\r?\n/)
						.map((line) => `+${line}`)
						.join("\n")}\n`;
				}
			} catch {
				// Ignore unreadable files.
			}
		}
	}

	return diff;
}

export async function getGitChangedFiles(cwd: string, baseCommit?: string): Promise<string[]> {
	const args = baseCommit ? ["diff", "--name-only", baseCommit] : ["status", "--porcelain"];
	const res = await runGit(cwd, args);
	if (res.code !== 0) return [];
	if (baseCommit) {
		return res.stdout
			.split(/\r?\n/)
			.map((l) => l.trim())
			.filter(Boolean);
	}
	return res.stdout
		.split(/\r?\n/)
		.filter((l) => l.length >= 4)
		.map((l) => l.slice(3).trim());
}
