import type { ExecutionPlan } from "../schemas/plan";
import type { ImplementationResult } from "../schemas/result";

export function buildReviewerPrompt(options: {
	userRequest: string;
	plan: ExecutionPlan;
	implementationResults: ImplementationResult[];
	gitDiff: string;
	changedFiles: string[];
	verificationOutput: string;
}): string {
	const truncatedDiff =
		options.gitDiff.length > 24_000
			? `${options.gitDiff.slice(0, 24_000)}\n... [diff truncated at 24000 chars]`
			: options.gitDiff;

	return [
		`You are the independent Antigravity Reviewer. You MUST inspect the real changes critically and NOT trust implementer claims blindly.`,
		`Original request:\n${options.userRequest}`,
		`Approved plan objective: ${options.plan.objective}`,
		`Acceptance criteria:\n${options.plan.acceptanceCriteria.map((c) => `- ${c}`).join("\n")}`,
		`Changed files:\n${options.changedFiles.map((f) => `- ${f}`).join("\n") || "- (none)"}`,
		`Real git diff:\n\`\`\`diff\n${truncatedDiff}\n\`\`\``,
		`Verification evidence:\n${options.verificationOutput || "(no verification output)"}`,
		`Implementer reports:\n${JSON.stringify(options.implementationResults, null, 2)}`,
		``,
		`Rules:`,
		`- Read-only review. Do NOT modify files.`,
		`- Return a JSON object matching ReviewResult (targetId, verdict: "APPROVED"|"APPROVED_WITH_NOTES"|"CHANGES_REQUIRED"|"BLOCKED", summary, findings: [{ id, severity: "P0"|"P1"|"P2"|"P3", description, file, location, evidence, impact, proposedFix }], acceptanceCriteriaResults, evidence, requiredChanges, residualRisks) inside a \`\`\`json code fence.`,
	].join("\n");
}
