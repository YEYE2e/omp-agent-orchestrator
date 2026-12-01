export type WorkflowState =
	| "IDLE"
	| "ANALYZING"
	| "PLANNING"
	| "WAITING_PLAN_APPROVAL"
	| "READY"
	| "DISPATCHING"
	| "IMPLEMENTING"
	| "VERIFYING"
	| "REVIEWING"
	| "WAITING_PERMISSION"
	| "CHANGES_REQUESTED"
	| "REPLANNING"
	| "WAITING_FINAL_APPROVAL"
	| "COMPLETED"
	| "PAUSED"
	| "BLOCKED"
	| "FAILED"
	| "CANCELLED"
	| "RECOVERING";

export const VALID_TRANSITIONS: Record<WorkflowState, readonly WorkflowState[]> = {
	IDLE: ["ANALYZING", "RECOVERING", "CANCELLED"],
	ANALYZING: ["PLANNING", "PAUSED", "BLOCKED", "FAILED", "CANCELLED"],
	PLANNING: ["WAITING_PLAN_APPROVAL", "READY", "WAITING_PERMISSION", "PAUSED", "BLOCKED", "FAILED", "CANCELLED"],
	WAITING_PLAN_APPROVAL: ["READY", "REPLANNING", "PAUSED", "CANCELLED"],
	READY: ["DISPATCHING", "PAUSED", "BLOCKED", "FAILED", "CANCELLED"],
	DISPATCHING: ["IMPLEMENTING", "REVIEWING", "PAUSED", "BLOCKED", "FAILED", "CANCELLED"],
	IMPLEMENTING: ["VERIFYING", "WAITING_PERMISSION", "PAUSED", "BLOCKED", "FAILED", "CANCELLED"],
	VERIFYING: ["DISPATCHING", "REVIEWING", "CHANGES_REQUESTED", "WAITING_FINAL_APPROVAL", "COMPLETED", "FAILED", "CANCELLED"],
	REVIEWING: ["WAITING_FINAL_APPROVAL", "CHANGES_REQUESTED", "REPLANNING", "WAITING_PERMISSION", "PAUSED", "BLOCKED", "FAILED", "CANCELLED"],
	WAITING_PERMISSION: ["PLANNING", "IMPLEMENTING", "REVIEWING", "PAUSED", "BLOCKED", "FAILED", "CANCELLED"],
	CHANGES_REQUESTED: ["DISPATCHING", "REPLANNING", "BLOCKED", "FAILED", "CANCELLED"],
	REPLANNING: ["WAITING_PLAN_APPROVAL", "READY", "BLOCKED", "FAILED", "CANCELLED"],
	WAITING_FINAL_APPROVAL: ["COMPLETED", "CHANGES_REQUESTED", "PAUSED", "CANCELLED"],
	COMPLETED: ["IDLE"],
	PAUSED: ["ANALYZING", "PLANNING", "READY", "DISPATCHING", "IMPLEMENTING", "REVIEWING", "WAITING_PLAN_APPROVAL", "WAITING_FINAL_APPROVAL", "CANCELLED"],
	BLOCKED: ["READY", "REPLANNING", "PAUSED", "FAILED", "CANCELLED"],
	FAILED: ["RECOVERING", "IDLE"],
	CANCELLED: ["IDLE"],
	RECOVERING: ["READY", "PAUSED", "BLOCKED", "FAILED", "CANCELLED"],
};

export interface StateTransitionRecord {
	from: WorkflowState;
	to: WorkflowState;
	reason: string;
	timestamp: string;
}

export class InvalidStateTransitionError extends Error {
	constructor(from: WorkflowState, to: WorkflowState) {
		super(`Invalid workflow state transition: ${from} -> ${to}`);
		this.name = "InvalidStateTransitionError";
	}
}

export class WorkflowStateMachine {
	private state: WorkflowState;
	private readonly history: StateTransitionRecord[] = [];

	constructor(initialState: WorkflowState = "IDLE") {
		this.state = initialState;
	}

	get current(): WorkflowState {
		return this.state;
	}

	canTransition(to: WorkflowState): boolean {
		return VALID_TRANSITIONS[this.state].includes(to);
	}

	transition(to: WorkflowState, reason = ""): StateTransitionRecord {
		if (!this.canTransition(to)) {
			throw new InvalidStateTransitionError(this.state, to);
		}
		const record: StateTransitionRecord = {
			from: this.state,
			to,
			reason,
			timestamp: new Date().toISOString(),
		};
		this.state = to;
		this.history.push(record);
		return record;
	}

	getHistory(): readonly StateTransitionRecord[] {
		return this.history;
	}
}
