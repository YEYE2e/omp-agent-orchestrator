import type { VerbosityLevel } from "../config/schema";
import type { WorkflowContextView } from "../orchestration/engine";

export function renderDashboardLines(
	view: WorkflowContextView,
	options: { verbosity?: VerbosityLevel; elapsedMs?: number } = {},
): string[] {
	const verbosity = options.verbosity ?? "normal";
	if (view.state === "IDLE" && verbosity === "compact") {
		return [`OMP Agent Orchestrator | Mode: ${view.mode.toUpperCase()} | Status: IDLE`];
	}

	const lines: string[] = [
		`OMP Agent Orchestrator`,
		``,
		`Workflow: ${view.objective || "(none)"}`,
		`Mode: ${view.mode.toUpperCase()} | Status: ${view.state}`,
	];

	if (options.elapsedMs !== undefined && verbosity !== "compact") {
		lines.push(`Elapsed: ${(options.elapsedMs / 1000).toFixed(1)}s | Review round: ${view.reviewRound}`);
	}

	if (view.tasks.length > 0) {
		lines.push(`Tasks:`);
		for (const t of view.tasks) {
			const icon =
				t.status === "completed"
					? "[OK]"
					: t.status === "running"
						? "[>>]"
						: t.status === "failed" || t.status === "blocked"
							? "[!!]"
							: "[..]";
			lines.push(`  ${icon} ${t.title}`);
		}
	}

	if (view.worktree) {
		lines.push(`Active worktree: ${view.worktree.branchName}`);
	}

	const pendingCount = view.pendingApproval ? 1 : 0;
	lines.push(`Pending approvals: ${pendingCount}${view.pendingApproval ? ` (${view.pendingApproval})` : ""}`);

	if (view.errorMessage) {
		lines.push(`Error: ${view.errorMessage}`);
	}

	return lines;
}
