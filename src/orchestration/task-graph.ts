import type { OrchestratorTask } from "../schemas/task";

export class TaskGraphError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "TaskGraphError";
	}
}

export class TaskGraph {
	private readonly tasks = new Map<string, OrchestratorTask>();

	constructor(initialTasks: OrchestratorTask[]) {
		for (const t of initialTasks) {
			if (this.tasks.has(t.taskId)) {
				throw new TaskGraphError(`Duplicate taskId in plan: '${t.taskId}'`);
			}
			this.tasks.set(t.taskId, { ...t });
		}
		this.validate();
	}

	validate(): void {
		// Verify all dependencies exist
		for (const task of this.tasks.values()) {
			for (const depId of task.dependencies) {
				if (!this.tasks.has(depId)) {
					throw new TaskGraphError(`Task '${task.taskId}' depends on unknown task '${depId}'`);
				}
				if (depId === task.taskId) {
					throw new TaskGraphError(`Task '${task.taskId}' cannot depend on itself`);
				}
			}
		}

		// DFS cycle detection
		const visiting = new Set<string>();
		const visited = new Set<string>();

		const dfs = (id: string) => {
			if (visited.has(id)) return;
			if (visiting.has(id)) {
				throw new TaskGraphError(`Dependency cycle detected involving task '${id}'`);
			}
			visiting.add(id);
			const task = this.tasks.get(id)!;
			for (const dep of task.dependencies) {
				dfs(dep);
			}
			visiting.delete(id);
			visited.add(id);
		};

		for (const id of this.tasks.keys()) {
			dfs(id);
		}
	}

	getTask(taskId: string): OrchestratorTask | undefined {
		return this.tasks.get(taskId);
	}

	listTasks(): OrchestratorTask[] {
		return [...this.tasks.values()];
	}

	getReadyTasks(): OrchestratorTask[] {
		const ready: OrchestratorTask[] = [];
		for (const task of this.tasks.values()) {
			if (task.status !== "pending" && task.status !== "ready") continue;
			const allDepsCompleted = task.dependencies.every((depId) => {
				const dep = this.tasks.get(depId);
				return dep?.status === "completed";
			});
			if (allDepsCompleted) {
				ready.push(task);
			}
		}
		return ready.sort((a, b) => a.priority - b.priority);
	}

	updateStatus(taskId: string, status: OrchestratorTask["status"]): void {
		const task = this.tasks.get(taskId);
		if (!task) throw new TaskGraphError(`Unknown task '${taskId}'`);
		task.status = status;
	}

	allCompleted(): boolean {
		return [...this.tasks.values()].every((t) => t.status === "completed");
	}

	hasFailedOrBlocked(): boolean {
		return [...this.tasks.values()].some((t) => t.status === "failed" || t.status === "blocked");
	}
}
