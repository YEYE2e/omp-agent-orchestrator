export interface TokenUsageReport {
	inputTokens: number | null;
	outputTokens: number | null;
	source: "provider-reported" | "unknown";
}

export interface WorkflowMetricsSnapshot {
	workflowId: string;
	startedAt: number;
	firstResponseMs: number | null;
	totalDurationMs: number | null;
	taskDurationsMs: Record<string, number>;
	reviewDurationsMs: number[];
	retries: number;
	errors: number;
	cancellations: number;
	reviewRounds: number;
	tokens: TokenUsageReport;
}

export class MetricsTracker {
	private readonly workflows = new Map<string, WorkflowMetricsSnapshot>();

	startWorkflow(workflowId: string): void {
		this.workflows.set(workflowId, {
			workflowId,
			startedAt: Date.now(),
			firstResponseMs: null,
			totalDurationMs: null,
			taskDurationsMs: {},
			reviewDurationsMs: [],
			retries: 0,
			errors: 0,
			cancellations: 0,
			reviewRounds: 0,
			tokens: {
				inputTokens: null,
				outputTokens: null,
				source: "unknown",
			},
		});
	}

	recordFirstResponse(workflowId: string): void {
		const m = this.workflows.get(workflowId);
		if (m && m.firstResponseMs === null) {
			m.firstResponseMs = Date.now() - m.startedAt;
		}
	}

	recordTaskDuration(workflowId: string, taskId: string, durationMs: number): void {
		const m = this.workflows.get(workflowId);
		if (m) m.taskDurationsMs[taskId] = durationMs;
	}

	recordReviewDuration(workflowId: string, durationMs: number): void {
		const m = this.workflows.get(workflowId);
		if (m) m.reviewDurationsMs.push(durationMs);
	}

	incrementRetry(workflowId: string): void {
		const m = this.workflows.get(workflowId);
		if (m) m.retries += 1;
	}

	incrementError(workflowId: string): void {
		const m = this.workflows.get(workflowId);
		if (m) m.errors += 1;
	}

	incrementCancellation(workflowId: string): void {
		const m = this.workflows.get(workflowId);
		if (m) m.cancellations += 1;
	}

	setReviewRounds(workflowId: string, rounds: number): void {
		const m = this.workflows.get(workflowId);
		if (m) m.reviewRounds = rounds;
	}

	recordReportedTokens(workflowId: string, inputTokens: number | null, outputTokens: number | null): void {
		const m = this.workflows.get(workflowId);
		if (!m) return;
		if (inputTokens === null && outputTokens === null) return;
		m.tokens = {
			inputTokens: (m.tokens.inputTokens ?? 0) + (inputTokens ?? 0),
			outputTokens: (m.tokens.outputTokens ?? 0) + (outputTokens ?? 0),
			source: "provider-reported",
		};
	}

	finishWorkflow(workflowId: string): WorkflowMetricsSnapshot | undefined {
		const m = this.workflows.get(workflowId);
		if (m) m.totalDurationMs = Date.now() - m.startedAt;
		return m ? structuredClone(m) : undefined;
	}

	getSnapshot(workflowId: string): WorkflowMetricsSnapshot | undefined {
		const m = this.workflows.get(workflowId);
		return m ? structuredClone(m) : undefined;
	}
}
