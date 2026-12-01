import { z } from "zod";
import { TaskSchema } from "./task";

export const PlanSchema = z.object({
	schemaVersion: z.literal(1).default(1),
	workflowId: z.string().min(1),
	objective: z.string().min(1),
	summary: z.string().min(1),
	assumptions: z.array(z.string()).default([]),
	scope: z.array(z.string()).default([]),
	outOfScope: z.array(z.string()).default([]),
	architectureNotes: z.string().default(""),
	risks: z.array(z.string()).default([]),
	tasks: z.array(TaskSchema).min(1),
	acceptanceCriteria: z.array(z.string().min(1)).min(1),
	verificationStrategy: z.string().min(1),
	requiresApproval: z.boolean().default(true),
});

export type ExecutionPlan = z.infer<typeof PlanSchema>;
