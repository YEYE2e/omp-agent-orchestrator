import { z } from "zod";

export const ImplementationStatusSchema = z.enum([
	"completed",
	"partial",
	"blocked",
	"failed",
]);

export const ImplementationResultSchema = z.object({
	taskId: z.string().min(1),
	status: ImplementationStatusSchema,
	summary: z.string().min(1),
	filesChanged: z.array(z.string()).default([]),
	testsExecuted: z.array(z.string()).default([]),
	testResults: z
		.object({
			passed: z.number().int().nonnegative().default(0),
			failed: z.number().int().nonnegative().default(0),
			skipped: z.number().int().nonnegative().default(0),
			details: z.string().default(""),
		})
		.default({ passed: 0, failed: 0, skipped: 0, details: "" }),
	commandsExecuted: z.array(z.string()).default([]),
	implementationNotes: z.string().default(""),
	deviations: z.array(z.string()).default([]),
	unresolvedIssues: z.array(z.string()).default([]),
	evidence: z.array(z.string()).default([]),
	sessionId: z.string().min(1),
});

export type ImplementationResult = z.infer<typeof ImplementationResultSchema>;
