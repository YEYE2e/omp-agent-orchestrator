import type { AgentProvider, AgentRole } from "../adapters/contracts";
import type { PersistedSessionRecord } from "./persistence";

export function makeSessionKey(workflowId: string, role: AgentRole, provider: AgentProvider): string {
	return `${workflowId}::${role}::${provider}`;
}

export class SessionRegistry {
	private readonly records = new Map<string, PersistedSessionRecord>();

	hydrate(items: PersistedSessionRecord[]): void {
		this.records.clear();
		for (const item of items) {
			this.records.set(makeSessionKey(item.workflowId, item.role, item.provider), item);
		}
	}

	upsert(record: PersistedSessionRecord): void {
		// Enforce invariant: coordinator and reviewer sessions must never share remoteSessionId.
		if (record.role === "reviewer" || record.role === "coordinator") {
			const oppositeRole: AgentRole = record.role === "reviewer" ? "coordinator" : "reviewer";
			const opposite = this.get(record.workflowId, oppositeRole, record.provider);
			if (opposite && opposite.remoteSessionId === record.remoteSessionId) {
				throw new Error(
					`Session isolation violation: ${record.role} cannot share session ID '${record.remoteSessionId}' with ${oppositeRole}`,
				);
			}
		}
		this.records.set(makeSessionKey(record.workflowId, record.role, record.provider), record);
	}

	get(workflowId: string, role: AgentRole, provider: AgentProvider): PersistedSessionRecord | undefined {
		return this.records.get(makeSessionKey(workflowId, role, provider));
	}

	listByWorkflow(workflowId: string): PersistedSessionRecord[] {
		return [...this.records.values()].filter((r) => r.workflowId === workflowId);
	}

	listAll(): PersistedSessionRecord[] {
		return [...this.records.values()];
	}
}
