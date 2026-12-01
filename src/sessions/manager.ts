import {
	ExecutionError,
	type AgentEvent,
	type AgentProvider,
	type AgentRole,
	type AgentSession,
} from "../adapters/contracts";
import type { AdapterRegistry } from "../adapters/registry";
import type { PermissionBroker } from "../security/permissions";
import { AtomicStateStore, type PersistedSessionRecord, type PersistedWorkflowSnapshot } from "./persistence";
import { SessionRegistry } from "./registry";

export class SessionManager {
	readonly registry = new SessionRegistry();
	private workflows: PersistedWorkflowSnapshot[] = [];

	constructor(
		private readonly store: AtomicStateStore,
		private readonly adapters: AdapterRegistry,
	) {
		const loaded = this.store.load();
		this.registry.hydrate(loaded.state.sessions);
		this.workflows = loaded.state.workflows;
	}

	async ensureSession(options: {
		workflowId: string;
		role: AgentRole;
		provider: AgentProvider;
		workspaceRoot: string;
		additionalDirectories?: string[];
		transport?: string;
		model?: string | null;
		readOnly?: boolean;
		forceFresh?: boolean;
		permissionBroker: PermissionBroker;
		onEvent?: (event: AgentEvent) => void;
	}): Promise<{ session: AgentSession; resumed: boolean; handoffNotice?: string }> {
		const adapter = this.adapters.get(options.provider);
		const existing = this.registry.get(options.workflowId, options.role, options.provider);

		if (!options.forceFresh && existing && existing.recoverable && existing.status !== "closed") {
			const live = adapter.getSessionStatus(existing.remoteSessionId);
			if (live && live.status !== "closed" && live.status !== "failed") {
				return { session: live, resumed: true };
			}

			try {
				const resumed = await adapter.resumeSession({
					sessionId: existing.remoteSessionId,
					role: options.role,
					workspaceRoot: options.workspaceRoot,
					additionalDirectories: options.additionalDirectories,
					transport: existing.transport,
					model: options.model,
					readOnly: options.readOnly,
					permissionBroker: options.permissionBroker,
					onEvent: options.onEvent,
				});
				this.recordSession(options.workflowId, resumed);
				return { session: resumed, resumed: true };
			} catch (err) {
				// Mark old session unrecoverable and fall through to create a fresh session with explicit notice.
				this.registry.upsert({
					...existing,
					status: "unrecoverable",
					recoverable: false,
					lastEvent: `Resume failed: ${err instanceof Error ? err.message : String(err)}`,
					updatedAt: new Date().toISOString(),
				});
				this.flush();
			}
		}

		const created = await adapter.createSession({
			role: options.role,
			workspaceRoot: options.workspaceRoot,
			additionalDirectories: options.additionalDirectories,
			transport: options.transport,
			model: options.model,
			readOnly: options.readOnly,
			permissionBroker: options.permissionBroker,
			onEvent: options.onEvent,
		});

		this.recordSession(options.workflowId, created);
		return {
			session: created,
			resumed: false,
			handoffNotice: existing
				? `Previous ${options.role} session (${existing.remoteSessionId}) was not recoverable; started fresh session ${created.sessionId}.`
				: undefined,
		};
	}

	recordSession(
		workflowId: string,
		session: AgentSession,
		extra?: { assignedTasks?: string[]; lastEvent?: string; resultRefs?: string[] },
	): void {
		const prev = this.registry.get(workflowId, session.role, session.provider);
		const record: PersistedSessionRecord = {
			workflowId,
			role: session.role,
			provider: session.provider,
			remoteSessionId: session.sessionId,
			transport: session.transport,
			workspace: session.workspaceRoot,
			modelRequested: session.modelRequested,
			modelEffective: session.modelEffective,
			status: session.status,
			assignedTasks: extra?.assignedTasks ?? prev?.assignedTasks ?? [],
			lastEvent: extra?.lastEvent ?? prev?.lastEvent,
			resultRefs: extra?.resultRefs ?? prev?.resultRefs ?? [],
			recoverable: session.resumable && session.status !== "closed",
			updatedAt: new Date().toISOString(),
		};
		this.registry.upsert(record);
		this.flush();
	}

	saveWorkflow(snapshot: PersistedWorkflowSnapshot): void {
		const idx = this.workflows.findIndex((w) => w.workflowId === snapshot.workflowId);
		if (idx >= 0) {
			this.workflows[idx] = snapshot;
		} else {
			this.workflows.push(snapshot);
		}
		this.flush();
	}

	getWorkflow(workflowId: string): PersistedWorkflowSnapshot | undefined {
		return this.workflows.find((w) => w.workflowId === workflowId);
	}

	listWorkflows(): PersistedWorkflowSnapshot[] {
		return [...this.workflows];
	}

	async closeWorkflowSessions(workflowId: string): Promise<void> {
		const sessions = this.registry.listByWorkflow(workflowId);
		for (const rec of sessions) {
			try {
				const adapter = this.adapters.get(rec.provider);
				await adapter.closeSession(rec.remoteSessionId);
				this.registry.upsert({
					...rec,
					status: "closed",
					recoverable: false,
					updatedAt: new Date().toISOString(),
				});
			} catch (err) {
				if (err instanceof ExecutionError && err.code === "UNSUPPORTED_CAPABILITY") continue;
			}
		}
		this.flush();
	}

	private flush(): void {
		this.store.save({
			schemaVersion: 1,
			sessions: this.registry.listAll(),
			workflows: this.workflows,
		});
	}
}
