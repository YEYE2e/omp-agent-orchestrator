import type { AgentEvent } from "../adapters/contracts";
import type { AdapterRegistry } from "../adapters/registry";
import type { OrchestrationMode, OrchestratorConfig } from "../config/schema";
import type { EventBus } from "../observability/event-bus";
import type { MetricsTracker } from "../observability/metrics";
import type { ExecutionPlan } from "../schemas/plan";
import type { ImplementationResult } from "../schemas/result";
import type { ReviewResult } from "../schemas/review";
import type { PermissionBroker } from "../security/permissions";
import type { SessionManager } from "../sessions/manager";
import { getGitDiff, inspectGitRepository } from "../workspace/git";
import { WorkspaceLockManager } from "../workspace/isolation";
import { createManagedWorktree, type ManagedWorktree } from "../workspace/worktree";
import { ConcurrencyController } from "./concurrency";
import { TaskDispatcher, type VerificationEvidence } from "./dispatcher";
import { WorkflowPlanner } from "./planner";
import { RetryPolicy } from "./retry-policy";
import { WorkflowReviewer } from "./reviewer";
import { WorkflowStateMachine, type WorkflowState } from "./state-machine";
import { TaskGraph } from "./task-graph";

export interface WorkflowContextView {
	workflowId: string;
	objective: string;
	mode: OrchestrationMode;
	state: WorkflowState;
	plan: ExecutionPlan | null;
	tasks: Array<{ taskId: string; title: string; status: string }>;
	implementationResults: ImplementationResult[];
	verifications: VerificationEvidence[];
	lastReview: ReviewResult | null;
	reviewRound: number;
	worktree: ManagedWorktree | null;
	pendingApproval: "plan" | "final" | null;
	errorMessage?: string;
}

export class OrchestrationEngine {
	private stateMachine = new WorkflowStateMachine("IDLE");
	private readonly concurrency: ConcurrencyController;
	private readonly retryPolicy: RetryPolicy;
	private readonly locks = new WorkspaceLockManager();
	private readonly planner: WorkflowPlanner;
	private readonly dispatcher: TaskDispatcher;
	private readonly reviewer: WorkflowReviewer;

	private currentWorkflowId: string | null = null;
	private currentRequest = "";
	private currentMode: OrchestrationMode;
	private currentPlan: ExecutionPlan | null = null;
	private currentGraph: TaskGraph | null = null;
	private currentWorktree: ManagedWorktree | null = null;
	private currentResults: ImplementationResult[] = [];
	private currentVerifications: VerificationEvidence[] = [];
	private lastReview: ReviewResult | null = null;
	private reviewRound = 0;
	private pendingApproval: "plan" | "final" | null = null;
	private approvalResolver: ((approved: boolean) => void) | null = null;
	private activeAbortController: AbortController | null = null;
	private lastErrorMessage: string | undefined;
	private paused = false;
	private pauseResumeResolver: (() => void) | null = null;
	private stateBeforePause: WorkflowState | null = null;

	constructor(
		private readonly config: OrchestratorConfig,
		private readonly adapters: AdapterRegistry,
		private readonly sessions: SessionManager,
		private readonly eventBus: EventBus,
		private readonly metrics: MetricsTracker,
		private readonly workspaceRoot: string,
		private readonly permissionBroker: PermissionBroker,
	) {
		this.currentMode = config.orchestration.defaultMode;
		this.concurrency = new ConcurrencyController(config.orchestration.maxConcurrentWorkers);
		this.retryPolicy = new RetryPolicy({ maxAttempts: 2, baseDelayMs: 500 });
		this.planner = new WorkflowPlanner(config, adapters, sessions, this.concurrency, this.retryPolicy);
		this.dispatcher = new TaskDispatcher(config, adapters, sessions, this.concurrency, this.retryPolicy, this.locks);
		this.reviewer = new WorkflowReviewer(config, adapters, sessions, this.concurrency, this.retryPolicy);
	}

	setMode(mode: OrchestrationMode): void {
		this.currentMode = mode;
	}

	getView(): WorkflowContextView {
		return {
			workflowId: this.currentWorkflowId ?? "none",
			objective: this.currentRequest,
			mode: this.currentMode,
			state: this.stateMachine.current,
			plan: this.currentPlan,
			tasks: this.currentGraph
				? this.currentGraph.listTasks().map((t) => ({ taskId: t.taskId, title: t.title, status: t.status }))
				: [],
			implementationResults: [...this.currentResults],
			verifications: [...this.currentVerifications],
			lastReview: this.lastReview,
			reviewRound: this.reviewRound,
			worktree: this.currentWorktree,
			pendingApproval: this.pendingApproval,
			errorMessage: this.lastErrorMessage,
		};
	}

	approvePending(approved = true): boolean {
		if (!this.approvalResolver) return false;
		const resolve = this.approvalResolver;
		this.approvalResolver = null;
		this.pendingApproval = null;
		resolve(approved);
		return true;
	}

	pauseWorkflow(): boolean {
		if (this.paused || !this.stateMachine.canTransition("PAUSED")) return false;
		this.paused = true;
		this.stateBeforePause = this.stateMachine.current;
		this.transition("PAUSED", "Paused by user");
		return true;
	}

	resumeWorkflow(): boolean {
		if (!this.paused) return false;
		this.paused = false;
		const target = this.stateBeforePause && this.stateMachine.canTransition(this.stateBeforePause)
			? this.stateBeforePause
			: "READY";
		this.stateBeforePause = null;
		if (this.stateMachine.canTransition(target)) {
			this.transition(target, "Resumed by user");
		}
		if (this.pauseResumeResolver) {
			const res = this.pauseResumeResolver;
			this.pauseResumeResolver = null;
			res();
		}
		return true;
	}

	async getActiveDiff(): Promise<string> {
		const target = this.currentWorktree?.worktreePath ?? this.workspaceRoot;
		return getGitDiff(target, this.currentWorktree?.baseCommit);
	}

	async cancelWorkflow(reason = "User cancelled"): Promise<void> {
		this.paused = false;
		if (this.pauseResumeResolver) {
			this.pauseResumeResolver();
			this.pauseResumeResolver = null;
		}
		this.activeAbortController?.abort(reason);
		this.approvePending(false);
		if (this.stateMachine.canTransition("CANCELLED")) {
			this.transition("CANCELLED", reason);
		}
		if (this.currentWorkflowId) {
			this.metrics.incrementCancellation(this.currentWorkflowId);
			await this.sessions.closeWorkflowSessions(this.currentWorkflowId);
		}
	}

	async chatWithCoordinator(message: string, onEvent?: (ev: AgentEvent) => void): Promise<string> {
		const wfId = this.currentWorkflowId ?? `chat-${Date.now()}`;
		const coordCfg = this.config.coordinator;
		const adapter = this.adapters.get(coordCfg.provider);
		const ensured = await this.sessions.ensureSession({
			workflowId: wfId,
			role: "coordinator",
			provider: coordCfg.provider,
			workspaceRoot: this.workspaceRoot,
			transport: coordCfg.transport,
			model: coordCfg.model,
			readOnly: coordCfg.readOnly,
			permissionBroker: this.permissionBroker,
			onEvent,
		});

		const res = await adapter.sendPrompt(
			ensured.session,
			{
				taskId: `${wfId}-chat`,
				prompt: message,
				workspaceRoot: this.workspaceRoot,
				model: coordCfg.model,
				readOnly: coordCfg.readOnly,
				timeoutMs: this.config.orchestration.plannerTimeoutMs,
			},
			{ onEvent },
		);
		return res.outputText;
	}

	async runWorkflow(options: {
		userRequest: string;
		mode?: OrchestrationMode;
		planOnly?: boolean;
		autoApproveForTest?: boolean;
		onEvent?: (ev: AgentEvent) => void;
	}): Promise<WorkflowContextView> {
		const workflowId = `wf-${Date.now().toString(36)}`;
		this.currentWorkflowId = workflowId;
		this.currentRequest = options.userRequest;
		this.currentMode = options.mode ?? this.currentMode;
		this.currentPlan = null;
		this.currentGraph = null;
		this.currentWorktree = null;
		this.currentResults = [];
		this.currentVerifications = [];
		this.lastReview = null;
		this.reviewRound = 0;
		this.lastErrorMessage = undefined;
		this.stateMachine = new WorkflowStateMachine("IDLE");
		this.activeAbortController = new AbortController();
		const signal = this.activeAbortController.signal;

		this.metrics.startWorkflow(workflowId);

		try {
			this.transition("ANALYZING", "Inspecting repository state");
			const git = await inspectGitRepository(this.workspaceRoot);
			const repoSummary = git.isGitRepo
				? `Git root: ${git.repoRoot}, branch: ${git.currentBranch}, baseCommit: ${git.baseCommit}, dirty: ${String(git.isDirty)}`
				: `Non-git workspace: ${this.workspaceRoot}`;

			this.transition("PLANNING", "Requesting execution plan from coordinator");
			const { plan } = await this.planner.createPlan({
				workflowId,
				userRequest: options.userRequest,
				mode: this.currentMode,
				workspaceRoot: this.workspaceRoot,
				repoSummary,
				permissionBroker: this.permissionBroker,
				onEvent: (ev) => {
					this.metrics.recordFirstResponse(workflowId);
					options.onEvent?.(ev);
				},
				signal,
			});

			this.currentPlan = plan;
			this.currentGraph = new TaskGraph(plan.tasks);
			this.persistSnapshot();

			if (options.planOnly) {
				this.transition("WAITING_PLAN_APPROVAL", "Plan-only mode completed; awaiting approval");
				return this.getView();
			}

			if (this.config.orchestration.requirePlanApproval && plan.requiresApproval) {
				this.transition("WAITING_PLAN_APPROVAL", "Waiting for user plan approval");
				const approved = options.autoApproveForTest
					? true
					: await this.waitForApproval("plan");
				if (!approved) {
					this.transition("CANCELLED", "Plan rejected by user");
					return this.getView();
				}
			}

			this.transition("READY", "Plan approved; preparing isolated workspace");

			let executionRoot = this.workspaceRoot;
			if (
				this.config.workspace.useWorktrees &&
				git.isGitRepo &&
				git.baseCommit &&
				this.currentMode !== "fast"
			) {
				this.currentWorktree = await createManagedWorktree({
					repoRoot: git.repoRoot,
					worktreeRootDir: this.config.workspace.worktreeRootDir,
					workflowId,
					baseCommit: git.baseCommit,
				});
				executionRoot = this.currentWorktree.worktreePath;
			}

			// Implementation + verification + review loop
			await this.executeTasksLoop(
				workflowId,
				executionRoot,
				git.isGitRepo ? git.repoRoot : null,
				git.baseCommit,
				signal,
				options.onEvent,
			);

			if (this.currentMode !== "fast") {
				await this.runReviewAndFixLoop(
					workflowId,
					options.userRequest,
					plan,
					executionRoot,
					git.baseCommit ?? undefined,
					signal,
					options.onEvent,
				);
			}

			if (this.stateMachine.current === "BLOCKED" || this.stateMachine.current === "FAILED") {
				return this.getView();
			}

			if (this.config.orchestration.requireFinalApproval) {
				this.transition("WAITING_FINAL_APPROVAL", "Awaiting user final integration approval");
				const approved = options.autoApproveForTest
					? true
					: await this.waitForApproval("final");
				if (!approved) {
					this.transition("CANCELLED", "Final integration declined by user");
					return this.getView();
				}
			}

			this.transition("COMPLETED", "Workflow completed successfully");
			this.metrics.finishWorkflow(workflowId);
			this.persistSnapshot();
			return this.getView();
		} catch (err) {
			this.lastErrorMessage = err instanceof Error ? err.message : String(err);
			this.metrics.incrementError(workflowId);
			if (this.stateMachine.current !== "CANCELLED" && this.stateMachine.canTransition("FAILED")) {
				this.transition("FAILED", this.lastErrorMessage);
			}
			this.persistSnapshot();
			return this.getView();
		}
	}

	private async waitIfPaused(): Promise<void> {
		if (!this.paused) return;
		await new Promise<void>((resolve) => {
			this.pauseResumeResolver = resolve;
		});
	}

	private async executeTasksLoop(
		workflowId: string,
		executionRoot: string,
		repoRoot: string | null,
		baseCommit: string | null,
		signal: AbortSignal,
		onEvent?: (ev: AgentEvent) => void,
	): Promise<void> {
		if (!this.currentGraph) return;

		while (!this.currentGraph.allCompleted()) {
			await this.waitIfPaused();
			if (signal.aborted) return;

			const ready = this.currentGraph.getReadyTasks();
			if (ready.length === 0) {
				this.transition("BLOCKED", "No ready tasks remaining in task graph");
				return;
			}

			const maxBatch =
				this.currentMode === "orchestrated" ? this.config.orchestration.maxConcurrentWorkers : 1;
			const batch = ready.slice(0, Math.max(1, maxBatch));

			for (const t of batch) {
				this.currentGraph.updateStatus(t.taskId, "running");
			}

			this.transition("DISPATCHING", `Dispatching ${batch.length} task(s): ${batch.map((t) => t.taskId).join(", ")}`);
			this.transition("IMPLEMENTING", `Implementing ${batch.length} task(s)`);

			const batchOutcomes = await Promise.all(
				batch.map(async (task, idx) => {
					let taskRoot = executionRoot;
					// For parallel tasks in ORCHESTRATED mode, isolate each concurrent worker in its own worktree.
					if (batch.length > 1 && idx > 0 && this.config.workspace.useWorktrees && repoRoot && baseCommit) {
						const taskWt = await createManagedWorktree({
							repoRoot,
							worktreeRootDir: this.config.workspace.worktreeRootDir,
							workflowId,
							taskId: task.taskId,
							baseCommit,
						});
						taskRoot = taskWt.worktreePath;
					}

					const t0 = Date.now();
					const dispatched = await this.dispatcher.dispatchTask({
						workflowId,
						task,
						workspaceRoot: taskRoot,
						permissionBroker: this.permissionBroker,
						onEvent,
						signal,
					});
					this.metrics.recordTaskDuration(workflowId, task.taskId, Date.now() - t0);
					return { task, dispatched };
				}),
			);

			this.transition("VERIFYING", `Verifying ${batchOutcomes.length} task(s)`);
			for (const { task, dispatched } of batchOutcomes) {
				this.currentResults.push(dispatched.result);
				this.currentVerifications.push(...dispatched.verifications);

				const verificationFailed = dispatched.verifications.some((v) => v.exitCode !== 0 && v.exitCode !== null);
				if (dispatched.result.status === "failed" || dispatched.result.status === "blocked") {
					this.currentGraph.updateStatus(task.taskId, "failed");
					this.transition("BLOCKED", `Task ${task.taskId} reported ${dispatched.result.status}`);
					return;
				}
				if (verificationFailed) {
					this.currentGraph.updateStatus(task.taskId, "failed");
					this.transition("FAILED", `Verification command failed for task ${task.taskId}`);
					return;
				}
				this.currentGraph.updateStatus(task.taskId, "completed");
			}
		}
	}

	private async runReviewAndFixLoop(
		workflowId: string,
		userRequest: string,
		plan: ExecutionPlan,
		executionRoot: string,
		baseCommit: string | undefined,
		signal: AbortSignal,
		onEvent?: (ev: AgentEvent) => void,
	): Promise<void> {
		const maxRounds = this.config.orchestration.maxReviewRounds;
		const verificationOutput = this.currentVerifications
			.map((v) => `$ ${v.command} (exit=${String(v.exitCode)})\n${v.output}`)
			.join("\n---\n");

		while (true) {
			this.transition("REVIEWING", `Running independent review round ${this.reviewRound + 1}`);
			const r0 = Date.now();
			const { review } = await this.reviewer.reviewChanges({
				workflowId,
				userRequest,
				plan,
				implementationResults: this.currentResults,
				workspaceRoot: executionRoot,
				baseCommit,
				verificationOutput,
				permissionBroker: this.permissionBroker,
				onEvent,
				signal,
			});
			this.metrics.recordReviewDuration(workflowId, Date.now() - r0);
			this.lastReview = review;

			if (review.verdict === "APPROVED" || review.verdict === "APPROVED_WITH_NOTES") {
				return;
			}

			if (review.verdict === "BLOCKED" || this.reviewRound >= maxRounds) {
				this.transition("BLOCKED", `Review ${review.verdict} after ${this.reviewRound} correction rounds`);
				return;
			}

			this.reviewRound += 1;
			this.metrics.setReviewRounds(workflowId, this.reviewRound);
			this.transition("CHANGES_REQUESTED", `Review requested changes (round ${this.reviewRound})`);
			this.transition("DISPATCHING", `Dispatching fix for review round ${this.reviewRound}`);
			this.transition("IMPLEMENTING", `Applying review fixes (round ${this.reviewRound})`);

			const fixTask = plan.tasks[0]!;
			const fixDispatch = await this.dispatcher.dispatchTask({
				workflowId,
				task: {
					...fixTask,
					taskId: `${fixTask.taskId}-fix-${this.reviewRound}`,
					title: `Fix review findings (round ${this.reviewRound})`,
					objective: "Address all P0/P1/P2 findings from independent review",
				},
				workspaceRoot: executionRoot,
				priorFindings: review.findings,
				permissionBroker: this.permissionBroker,
				onEvent,
				signal,
			});

			this.currentResults.push(fixDispatch.result);
			this.currentVerifications.push(...fixDispatch.verifications);
			this.transition("VERIFYING", `Re-verifying after review fix round ${this.reviewRound}`);
		}
	}

	private waitForApproval(kind: "plan" | "final"): Promise<boolean> {
		this.pendingApproval = kind;
		this.persistSnapshot();
		return new Promise<boolean>((resolve) => {
			this.approvalResolver = resolve;
		});
	}

	private transition(to: WorkflowState, reason: string): void {
		const record = this.stateMachine.transition(to, reason);
		this.eventBus.emit({
			workflowId: this.currentWorkflowId ?? "system",
			agentRole: "controller",
			provider: "omp",
			eventType: "state.transition",
			severity: "info",
			correlationId: `${this.currentWorkflowId ?? "wf"}-${Date.now()}`,
			payload: { from: record.from, to: record.to, reason },
		});
		this.persistSnapshot();
	}

	private persistSnapshot(): void {
		if (!this.currentWorkflowId || !this.config.persistence.enabled) return;
		this.sessions.saveWorkflow({
			workflowId: this.currentWorkflowId,
			objective: this.currentRequest,
			mode: this.currentMode,
			state: this.stateMachine.current,
			baseCommit: this.currentWorktree?.baseCommit,
			worktreePath: this.currentWorktree?.worktreePath,
			worktreeBranch: this.currentWorktree?.branchName,
			planJson: this.currentPlan ?? undefined,
			reviewRound: this.reviewRound,
			replanCount: 0,
			updatedAt: new Date().toISOString(),
		});
	}
}
