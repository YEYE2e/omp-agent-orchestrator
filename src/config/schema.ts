import { z } from "zod";

export const ProviderNameSchema = z.enum(["antigravity", "opencode", "codex"]);
export type ProviderName = z.infer<typeof ProviderNameSchema>;

export const AntigravityTransportSchema = z.enum([
	"auto",
	"acp",
	"headless-stream",
	"headless-once",
]);
export type AntigravityTransport = z.infer<typeof AntigravityTransportSchema>;

export const OpenCodeTransportSchema = z.enum(["auto", "acp", "cli"]);
export type OpenCodeTransport = z.infer<typeof OpenCodeTransportSchema>;

export const OrchestrationModeSchema = z.enum(["fast", "delegated", "orchestrated"]);
export type OrchestrationMode = z.infer<typeof OrchestrationModeSchema>;

export const ExtensionModeSchema = z.enum(["native", "external-agent"]);
export type ExtensionMode = z.infer<typeof ExtensionModeSchema>;

export const VerbosityLevelSchema = z.enum(["compact", "normal", "verbose", "debug"]);
export type VerbosityLevel = z.infer<typeof VerbosityLevelSchema>;

export const PermissionModeSchema = z.enum(["interactive", "strict-deny"]);
export type PermissionMode = z.infer<typeof PermissionModeSchema>;

export const RoleConfigSchema = z.object({
	provider: ProviderNameSchema,
	transport: z.string().min(1).default("auto"),
	model: z.string().min(1).nullable().default(null),
	agent: z.string().min(1).nullable().default(null),
	persistentSession: z.boolean().default(true),
	independentSession: z.boolean().default(false),
	readOnly: z.boolean().default(false),
	timeoutMs: z.number().int().positive().max(3_600_000).default(300_000),
	binaryPath: z.string().min(1).optional(),
});
export type RoleConfig = z.infer<typeof RoleConfigSchema>;

export const OrchestratorConfigSchema = z.object({
	version: z.literal(1).default(1),
	mode: ExtensionModeSchema.default("native"),
	orchestration: z
		.object({
			defaultMode: OrchestrationModeSchema.default("delegated"),
			maxConcurrentWorkers: z.number().int().min(1).max(4).default(2),
			maxReviewRounds: z.number().int().min(0).max(5).default(2),
			maxReplans: z.number().int().min(0).max(3).default(1),
			requirePlanApproval: z.boolean().default(true),
			requireFinalApproval: z.boolean().default(true),
			allowRecursiveDelegation: z.boolean().default(false),
			plannerTimeoutMs: z.number().int().positive().max(1_800_000).default(240_000),
			implementerTimeoutMs: z.number().int().positive().max(3_600_000).default(600_000),
			reviewerTimeoutMs: z.number().int().positive().max(1_800_000).default(240_000),
		})
		.default({}),
	coordinator: RoleConfigSchema.default({
		provider: "antigravity",
		transport: "auto",
		model: null,
		agent: null,
		persistentSession: true,
		independentSession: false,
		readOnly: true,
		timeoutMs: 240_000,
	}),
	implementer: RoleConfigSchema.default({
		provider: "opencode",
		transport: "auto",
		model: null,
		agent: null,
		persistentSession: true,
		independentSession: false,
		readOnly: false,
		timeoutMs: 600_000,
	}),
	reviewer: RoleConfigSchema.default({
		provider: "antigravity",
		transport: "auto",
		model: null,
		agent: null,
		persistentSession: false,
		independentSession: true,
		readOnly: true,
		timeoutMs: 240_000,
	}),
	workspace: z
		.object({
			useWorktrees: z.boolean().default(true),
			protectDirtyWorkspace: z.boolean().default(true),
			autoMerge: z.boolean().default(false),
			autoPush: z.boolean().default(false),
			worktreeRootDir: z.string().min(1).default(".omp-orchestrator/worktrees"),
		})
		.default({}),
	security: z
		.object({
			permissionMode: PermissionModeSchema.default("interactive"),
			allowCredentialExtraction: z.literal(false).default(false),
			allowDangerousOperations: z.boolean().default(false),
			redactSecretsInLogs: z.boolean().default(true),
			allowedVerificationCommands: z
				.array(z.string().min(1))
				.default(["bun", "npm", "pnpm", "yarn", "node", "tsc", "pytest", "go", "cargo", "vitest", "jest"]),
		})
		.default({}),
	ui: z
		.object({
			verbosity: VerbosityLevelSchema.default("normal"),
			showAgentEvents: z.boolean().default(true),
			showMetrics: z.boolean().default(true),
		})
		.default({}),
	persistence: z
		.object({
			enabled: z.boolean().default(true),
			stateDir: z.string().min(1).default(".omp-orchestrator/state"),
		})
		.default({}),
});

export type OrchestratorConfig = z.infer<typeof OrchestratorConfigSchema>;
