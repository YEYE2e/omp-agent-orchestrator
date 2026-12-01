import type { AgentEvent } from "../adapters/contracts";
import type { AdapterRegistry } from "../adapters/registry";
import type { OrchestratorConfig } from "../config/schema";
import { buildReviewerPrompt } from "../prompts/reviewer";
import type { ExecutionPlan } from "../schemas/plan";
import type { ImplementationResult } from "../schemas/result";
import { ReviewResultSchema, type ReviewResult } from "../schemas/review";
import type { PermissionBroker } from "../security/permissions";
import type { SessionManager } from "../sessions/manager";
import { getGitChangedFiles, getGitDiff } from "../workspace/git";
import { assertWorkspaceUnmodified, captureDirtySignature } from "../workspace/readonly-guard";
import { ConcurrencyController } from "./concurrency";
import { extractAndValidateJson } from "./json-extract";
import type { RetryPolicy } from "./retry-policy";

export class WorkflowReviewer {
	constructor(
		private readonly config: OrchestratorConfig,
		private readonly adapters: AdapterRegistry,
		private readonly sessions: SessionManager,
		private readonly concurrency: ConcurrencyController,
		private readonly retryPolicy: RetryPolicy,
	) {}

	async reviewChanges(options: {
		workflowId: string;
		userRequest: string;
		plan: ExecutionPlan;
		implementationResults: ImplementationResult[];
		workspaceRoot: string;
		baseCommit?: string;
		verificationOutput: string;
		permissionBroker: PermissionBroker;
		onEvent?: (event: AgentEvent) => void;
		signal?: AbortSignal;
	}): Promise<{ review: ReviewResult; sessionId: string }> {
		if (!this.concurrency.acquireReviewer()) {
			throw new Error("A review is already active for this workflow.");
		}

		try {
			const revCfg = this.config.reviewer;
			const adapter = this.adapters.get(revCfg.provider);

			// Always force a fresh independent session for the reviewer so it does not share planner context.
			const ensured = await this.sessions.ensureSession({
				workflowId: options.workflowId,
				role: "reviewer",
				provider: revCfg.provider,
				workspaceRoot: options.workspaceRoot,
				transport: revCfg.transport,
				model: revCfg.model,
				readOnly: true,
				forceFresh: revCfg.independentSession,
				permissionBroker: options.permissionBroker,
				onEvent: options.onEvent,
			});

			const [gitDiff, changedFiles] = await Promise.all([
				getGitDiff(options.workspaceRoot, options.baseCommit),
				getGitChangedFiles(options.workspaceRoot, options.baseCommit),
			]);

			const prompt = buildReviewerPrompt({
				userRequest: options.userRequest,
				plan: options.plan,
				implementationResults: options.implementationResults,
				gitDiff,
				changedFiles,
				verificationOutput: options.verificationOutput,
			});

			const beforeSig = await captureDirtySignature(options.workspaceRoot);

			const result = await this.retryPolicy.execute(
				() =>
					adapter.sendPrompt(
						ensured.session,
						{
							taskId: `${options.workflowId}-review`,
							prompt,
							workspaceRoot: options.workspaceRoot,
							model: revCfg.model,
							readOnly: true,
							timeoutMs: this.config.orchestration.reviewerTimeoutMs,
						},
						{ onEvent: options.onEvent, signal: options.signal },
					),
				{ signal: options.signal },
			);

			await assertWorkspaceUnmodified(options.workspaceRoot, beforeSig, "reviewer");

			const raw = result.structuredOutput ?? result.outputText;
			const review: ReviewResult =
				typeof raw === "string"
					? extractAndValidateJson(raw, ReviewResultSchema, "ReviewResult")
					: ReviewResultSchema.parse(raw);

			return { review, sessionId: ensured.session.sessionId };
		} finally {
			this.concurrency.releaseReviewer();
		}
	}
}
