import type { AgentRole, AgentProvider } from "../adapters/contracts";
import { redactObject } from "../security/redaction";

export type EventSeverity = "debug" | "info" | "warn" | "error";

export interface OrchestratorEvent {
	timestamp: string;
	workflowId: string;
	taskId?: string;
	agentRole?: AgentRole | "controller";
	provider?: AgentProvider | "omp";
	sessionId?: string;
	eventType: string;
	severity: EventSeverity;
	correlationId: string;
	payload?: Record<string, unknown>;
}

export type OrchestratorEventListener = (event: OrchestratorEvent) => void;

export class EventBus {
	private readonly listeners = new Set<OrchestratorEventListener>();
	private readonly ringBuffer: OrchestratorEvent[] = [];

	constructor(private readonly maxBufferSize = 1000) {}

	subscribe(listener: OrchestratorEventListener): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	emit(event: Omit<OrchestratorEvent, "timestamp"> & { timestamp?: string }): OrchestratorEvent {
		const sanitized: OrchestratorEvent = {
			...event,
			timestamp: event.timestamp ?? new Date().toISOString(),
			payload: event.payload ? (redactObject(event.payload) as Record<string, unknown>) : undefined,
		};

		this.ringBuffer.push(sanitized);
		if (this.ringBuffer.length > this.maxBufferSize) {
			this.ringBuffer.shift();
		}

		for (const listener of this.listeners) {
			try {
				listener(sanitized);
			} catch {
				// Observer errors must never crash orchestration control flow.
			}
		}

		return sanitized;
	}

	getRecentEvents(limit = 50): OrchestratorEvent[] {
		return this.ringBuffer.slice(-Math.max(0, limit));
	}

	exportJson(): string {
		return JSON.stringify(this.ringBuffer, null, 2);
	}
}
