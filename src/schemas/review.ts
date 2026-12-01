import { z } from "zod";

export const ReviewVerdictSchema = z.enum([
	"APPROVED",
	"APPROVED_WITH_NOTES",
	"CHANGES_REQUIRED",
	"BLOCKED",
]);
export type ReviewVerdict = z.infer<typeof ReviewVerdictSchema>;

export const FindingSeveritySchema = z.enum(["P0", "P1", "P2", "P3"]);
export type FindingSeverity = z.infer<typeof FindingSeveritySchema>;

export const ReviewFindingSchema = z.object({
	id: z.string().min(1),
	severity: FindingSeveritySchema,
	description: z.string().min(1),
	file: z.string().optional(),
	location: z.string().optional(),
	evidence: z.string().min(1),
	impact: z.string().min(1),
	proposedFix: z.string().min(1),
});
export type ReviewFinding = z.infer<typeof ReviewFindingSchema>;

export const AcceptanceCriterionResultSchema = z.object({
	criterion: z.string().min(1),
	met: z.boolean(),
	evidence: z.string().default(""),
});

export const ReviewResultSchema = z.object({
	targetId: z.string().min(1),
	verdict: ReviewVerdictSchema,
	summary: z.string().min(1),
	findings: z.array(ReviewFindingSchema).default([]),
	acceptanceCriteriaResults: z.array(AcceptanceCriterionResultSchema).default([]),
	evidence: z.array(z.string()).default([]),
	requiredChanges: z.array(z.string()).default([]),
	residualRisks: z.array(z.string()).default([]),
});

export type ReviewResult = z.infer<typeof ReviewResultSchema>;
