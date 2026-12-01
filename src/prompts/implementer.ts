import type { OrchestratorTask } from "../schemas/task";
import type { ReviewFinding } from "../schemas/review";

export function buildImplementerTaskPrompt(options: {
	task: OrchestratorTask;
	workspaceRoot: string;
	priorFindings?: ReviewFinding[];
	handoffSummary?: string;
}): string {
	const findingsSection =
		options.priorFindings && options.priorFindings.length > 0
			? `\nReview findings to fix:\n${options.priorFindings
					.map((f) => `- [${f.severity}] ${f.id} (${f.file ?? "unknown"}): ${f.description} | Fix: ${f.proposedFix}`)
					.join("\n")}`
			: "";

	const handoffSection = options.handoffSummary ? `\nRelevant prior context:\n${options.handoffSummary}` : "";

	return [
		`You are the OpenCode Implementer working in '${options.workspaceRoot}'.`,
		`Task ID: ${options.task.taskId}`,
		`Title: ${options.task.title}`,
		`Objective: ${options.task.objective}`,
		`Description:\n${options.task.description}`,
		`Allowed paths: ${options.task.allowedPaths.length > 0 ? options.task.allowedPaths.join(", ") : "(within workspace)"}`,
		`Prohibited paths: ${options.task.prohibitedPaths.join(", ")}`,
		`Acceptance criteria:\n${options.task.acceptanceCriteria.map((c) => `- ${c}`).join("\n")}`,
		`Verification commands:\n${options.task.verificationCommands.map((c) => `- ${c}`).join("\n") || "- (none specified)"}`,
		handoffSection,
		findingsSection,
		``,
		`Rules:`,
		`- Read before editing. Keep changes minimal and strictly scoped.`,
		`- Do NOT run git commit or git push.`,
		`- Do NOT mark yourself approved.`,
		`- Return a JSON object matching ImplementationResult (taskId, status, summary, filesChanged, testsExecuted, testResults, commandsExecuted, implementationNotes, deviations, unresolvedIssues, evidence, sessionId) inside a \`\`\`json code fence.`,
	].join("\n");
}
