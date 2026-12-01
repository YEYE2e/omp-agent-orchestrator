import { redactObject, redactSecrets } from "../security/redaction";
import type { EventBus, EventSeverity } from "./event-bus";

export class OrchestratorLogger {
	constructor(
		private readonly eventBus: EventBus,
		private readonly component: string,
	) {}

	log(
		severity: EventSeverity,
		message: string,
		meta: {
			workflowId?: string;
			taskId?: string;
			correlationId?: string;
			data?: Record<string, unknown>;
		} = {},
	): void {
		this.eventBus.emit({
			workflowId: meta.workflowId ?? "system",
			taskId: meta.taskId,
			agentRole: "controller",
			provider: "omp",
			eventType: `log.${this.component}`,
			severity,
			correlationId: meta.correlationId ?? `${this.component}-${Date.now()}`,
			payload: {
				message: redactSecrets(message),
				...(meta.data ? { data: redactObject(meta.data) } : {}),
			},
		});
	}

	info(message: string, meta?: Parameters<OrchestratorLogger["log"]>[2]): void {
		this.log("info", message, meta);
	}

	warn(message: string, meta?: Parameters<OrchestratorLogger["log"]>[2]): void {
		this.log("warn", message, meta);
	}

	error(message: string, meta?: Parameters<OrchestratorLogger["log"]>[2]): void {
		this.log("error", message, meta);
	}

	debug(message: string, meta?: Parameters<OrchestratorLogger["log"]>[2]): void {
		this.log("debug", message, meta);
	}
}
