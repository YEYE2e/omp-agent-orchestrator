import { z } from "zod";

export const RiskLevelSchema = z.enum(["low", "medium", "high", "critical"]);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const TaskStatusSchema = z.enum([
	"pending",
	"ready",
	"running",
	"completed",
	"failed",
	"blocked",
	"cancelled",
]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TaskSchema = z.object({
	taskId: z.string().min(1),
	title: z.string().min(1),
	objective: z.string().min(1),
	description: z.string().min(1),
	dependencies: z.array(z.string().min(1)).default([]),
	assignedRole: z.enum(["implementer", "coordinator", "reviewer"]).default("implementer"),
	priority: z.number().int().min(1).max(10).default(5),
	allowedPaths: z.array(z.string().min(1)).default([]),
	prohibitedPaths: z.array(z.string().min(1)).default([".env", ".git", "node_modules"]),
	expectedChanges: z.array(z.string().min(1)).default([]),
	acceptanceCriteria: z.array(z.string().min(1)).min(1),
	verificationCommands: z.array(z.string().min(1)).default([]),
	riskLevel: RiskLevelSchema.default("low"),
	requiresApproval: z.boolean().default(false),
	status: TaskStatusSchema.default("pending"),
});

export type OrchestratorTask = z.infer<typeof TaskSchema>;
