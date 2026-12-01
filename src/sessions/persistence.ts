import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";

export const PersistedSessionRecordSchema = z.object({
	workflowId: z.string().min(1),
	role: z.enum(["coordinator", "implementer", "reviewer"]),
	provider: z.enum(["antigravity", "opencode", "codex"]),
	remoteSessionId: z.string().min(1),
	conversationId: z.string().optional(),
	transport: z.string().min(1),
	workspace: z.string().min(1),
	modelRequested: z.string().nullable(),
	modelEffective: z.string().nullable(),
	status: z.enum(["initializing", "ready", "running", "closed", "failed", "unrecoverable"]),
	assignedTasks: z.array(z.string()).default([]),
	lastEvent: z.string().optional(),
	resultRefs: z.array(z.string()).default([]),
	recoverable: z.boolean().default(true),
	updatedAt: z.string().min(1),
});
export type PersistedSessionRecord = z.infer<typeof PersistedSessionRecordSchema>;

export const PersistedWorkflowSnapshotSchema = z.object({
	workflowId: z.string().min(1),
	objective: z.string().min(1),
	mode: z.enum(["fast", "delegated", "orchestrated"]),
	state: z.string().min(1),
	baseCommit: z.string().optional(),
	worktreePath: z.string().optional(),
	worktreeBranch: z.string().optional(),
	planJson: z.unknown().optional(),
	reviewRound: z.number().int().nonnegative().default(0),
	replanCount: z.number().int().nonnegative().default(0),
	updatedAt: z.string().min(1),
});
export type PersistedWorkflowSnapshot = z.infer<typeof PersistedWorkflowSnapshotSchema>;

export const PersistedStateFileSchema = z.object({
	schemaVersion: z.literal(1).default(1),
	sessions: z.array(PersistedSessionRecordSchema).default([]),
	workflows: z.array(PersistedWorkflowSnapshotSchema).default([]),
});
export type PersistedStateFile = z.infer<typeof PersistedStateFileSchema>;

export class AtomicStateStore {
	constructor(private readonly filePath: string) {}

	load(): { state: PersistedStateFile; recoveredFromCorruption: boolean; warning?: string } {
		if (!fs.existsSync(this.filePath)) {
			return {
				state: { schemaVersion: 1, sessions: [], workflows: [] },
				recoveredFromCorruption: false,
			};
		}

		try {
			const raw = fs.readFileSync(this.filePath, "utf8");
			const parsed = JSON.parse(raw);
			const validated = PersistedStateFileSchema.safeParse(parsed);
			if (!validated.success) {
				const backupPath = `${this.filePath}.corrupt-${Date.now()}.bak`;
				fs.copyFileSync(this.filePath, backupPath);
				return {
					state: { schemaVersion: 1, sessions: [], workflows: [] },
					recoveredFromCorruption: true,
					warning: `Persisted state failed schema validation; backed up to ${backupPath}`,
				};
			}
			return { state: validated.data, recoveredFromCorruption: false };
		} catch (err) {
			const backupPath = `${this.filePath}.corrupt-${Date.now()}.bak`;
			try {
				fs.copyFileSync(this.filePath, backupPath);
			} catch {
				// Best effort backup.
			}
			return {
				state: { schemaVersion: 1, sessions: [], workflows: [] },
				recoveredFromCorruption: true,
				warning: `Corrupt persisted state (${err instanceof Error ? err.message : String(err)}); backed up to ${backupPath}`,
			};
		}
	}

	save(state: PersistedStateFile): void {
		const dir = path.dirname(this.filePath);
		fs.mkdirSync(dir, { recursive: true });
		const tempPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
		const serialized = JSON.stringify(state, null, 2);

		const fd = fs.openSync(tempPath, "w", 0o600);
		try {
			fs.writeSync(fd, serialized, 0, "utf8");
			fs.fsyncSync(fd);
		} finally {
			fs.closeSync(fd);
		}
		fs.renameSync(tempPath, this.filePath);
	}
}
