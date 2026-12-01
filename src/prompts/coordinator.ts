import type { OrchestrationMode } from "../config/schema";

export function buildCoordinatorPlanPrompt(options: {
	workflowId: string;
	userRequest: string;
	mode: OrchestrationMode;
	repoSummary: string;
}): string {
	return [
		`You are the Antigravity Coordinator / Planner for workflow '${options.workflowId}'.`,
		`Execution profile: ${options.mode.toUpperCase()}.`,
		`Repository context:\n${options.repoSummary}`,
		`User request:\n${options.userRequest}`,
		``,
		`Instructions:`,
		`- Inspect the repository read-only. Do NOT edit production files.`,
		`- Produce a valid JSON object matching the ExecutionPlan schema (schemaVersion: 1, workflowId, objective, summary, assumptions, scope, outOfScope, architectureNotes, risks, tasks, acceptanceCriteria, verificationStrategy, requiresApproval).`,
		`- Each task must have: taskId, title, objective, description, dependencies, assignedRole ("implementer"), priority (1-10), allowedPaths, prohibitedPaths, expectedChanges, acceptanceCriteria (min 1), verificationCommands, riskLevel ("low"|"medium"|"high"|"critical"), requiresApproval, status ("pending").`,
		`- Return ONLY the JSON object inside a \`\`\`json code fence.`,
	].join("\n");
}

export function buildCoordinatorChatPrompt(userMessage: string): string {
	return userMessage;
}
