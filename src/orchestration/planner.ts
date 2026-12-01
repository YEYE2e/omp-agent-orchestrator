import type { AgentEvent } from "../adapters/contracts";
import type { AdapterRegistry } from "../adapters/registry";
import type { OrchestrationMode, OrchestratorConfig } from "../config/schema";
import { buildCoordinatorPlanPrompt } from "../prompts/coordinator";
import { PlanSchema, type ExecutionPlan } from "../schemas/plan";
import type { PermissionBroker } from "../security/permissions";
import type { SessionManager } from "../sessions/manager";
import { assertWorkspaceUnmodified, captureDirtySignature } from "../workspace/readonly-guard";
import { ConcurrencyController } from "./concurrency";
import { extractAndValidateJson } from "./json-extract";
import type { RetryPolicy } from "./retry-policy";

export class WorkflowPlanner {
	constructor(
		private readonly config: OrchestratorConfig,
		private readonly adapters: AdapterRegistry,
		private readonly sessions: SessionManager,
		private readonly concurrency: ConcurrencyController,
		private readonly retryPolicy: RetryPolicy,
	) {}

	async createPlan(options: {
		workflowId: string;
		userRequest: string;
		mode: OrchestrationMode;
		workspaceRoot: string;
		repoSummary: string;
		permissionBroker: PermissionBroker;
		onEvent?: (event: AgentEvent) => void;
		signal?: AbortSignal;
	}): Promise<{ plan: ExecutionPlan; sessionId: string; handoffNotice?: string }> {
		if (!this.concurrency.acquirePlanner()) {
			throw new Error("A planning step is already active for this workflow.");
		}

		try {
			const coordCfg = this.config.coordinator;
			const adapter = this.adapters.get(coordCfg.provider);

			const ensured = await this.sessions.ensureSession({
				workflowId: options.workflowId,
				role: "coordinator",
				provider: coordCfg.provider,
				workspaceRoot: options.workspaceRoot,
				transport: coordCfg.transport,
				model: coordCfg.model,
				readOnly: coordCfg.readOnly,
				permissionBroker: options.permissionBroker,
				onEvent: options.onEvent,
			});

			const prompt = buildCoordinatorPlanPrompt({
				workflowId: options.workflowId,
				userRequest: options.userRequest,
				mode: options.mode,
				repoSummary: options.repoSummary,
			});

			const beforeSig = coordCfg.readOnly ? await captureDirtySignature(options.workspaceRoot) : null;

			const result = await this.retryPolicy.execute(
				() =>
					adapter.sendPrompt(
						ensured.session,
						{
							taskId: `${options.workflowId}-plan`,
							prompt,
							workspaceRoot: options.workspaceRoot,
							model: coordCfg.model,
							readOnly: coordCfg.readOnly,
							timeoutMs: this.config.orchestration.plannerTimeoutMs,
						},
						{ onEvent: options.onEvent, signal: options.signal },
					),
				{ signal: options.signal },
			);

			if (beforeSig) {
				await assertWorkspaceUnmodified(options.workspaceRoot, beforeSig, "coordinator");
			}

			const rawObj = result.structuredOutput ?? result.outputText;
			const plan: ExecutionPlan =
				typeof rawObj === "string"
					? extractAndValidateJson(rawObj, PlanSchema, "ExecutionPlan")
					: PlanSchema.parse(rawObj);

			return {
				plan,
				sessionId: ensured.session.sessionId,
				handoffNotice: ensured.handoffNotice,
			};
		} finally {
			this.concurrency.releasePlanner();
		}
	}
}
