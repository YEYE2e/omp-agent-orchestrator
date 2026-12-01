import type { AgentEvent } from "../adapters/contracts";
import type { AdapterRegistry } from "../adapters/registry";
import type { OrchestratorConfig } from "../config/schema";
import { buildImplementerTaskPrompt } from "../prompts/implementer";
import { ImplementationResultSchema, type ImplementationResult } from "../schemas/result";
import type { ReviewFinding } from "../schemas/review";
import type { OrchestratorTask } from "../schemas/task";
import type { PermissionBroker } from "../security/permissions";
import { validateVerificationCommand } from "../security/validation";
import type { SessionManager } from "../sessions/manager";
import { runOneShotProcess } from "../transport/process";
import type { WorkspaceLockManager } from "../workspace/isolation";
import { ConcurrencyController } from "./concurrency";
import { extractAndValidateJson } from "./json-extract";
import type { RetryPolicy } from "./retry-policy";

export interface VerificationEvidence {
	command: string;
	exitCode: number | null;
	output: string;
	rejectedReason?: string;
}

export class TaskDispatcher {
	constructor(
		private readonly config: OrchestratorConfig,
		private readonly adapters: AdapterRegistry,
		private readonly sessions: SessionManager,
		private readonly concurrency: ConcurrencyController,
		private readonly retryPolicy: RetryPolicy,
		private readonly locks: WorkspaceLockManager,
	) {}

	async dispatchTask(options: {
		workflowId: string;
		task: OrchestratorTask;
		workspaceRoot: string;
		priorFindings?: ReviewFinding[];
		handoffSummary?: string;
		permissionBroker: PermissionBroker;
		onEvent?: (event: AgentEvent) => void;
		signal?: AbortSignal;
	}): Promise<{ result: ImplementationResult; verifications: VerificationEvidence[]; handoffNotice?: string }> {
		if (!this.locks.acquire(options.workspaceRoot, options.task.taskId)) {
			throw new Error(
				`Workspace '${options.workspaceRoot}' is locked by another concurrent task (${this.locks.getOwner(options.workspaceRoot)}).`,
			);
		}
		if (!this.concurrency.acquireImplementer()) {
			this.locks.release(options.workspaceRoot, options.task.taskId);
			throw new Error("Maximum concurrent implementers reached.");
		}

		try {
			const implCfg = this.config.implementer;
			const adapter = this.adapters.get(implCfg.provider);

			const ensured = await this.sessions.ensureSession({
				workflowId: options.workflowId,
				role: "implementer",
				provider: implCfg.provider,
				workspaceRoot: options.workspaceRoot,
				transport: implCfg.transport,
				model: implCfg.model,
				readOnly: false,
				permissionBroker: options.permissionBroker,
				onEvent: options.onEvent,
			});

			const prompt = buildImplementerTaskPrompt({
				task: options.task,
				workspaceRoot: options.workspaceRoot,
				priorFindings: options.priorFindings,
				handoffSummary: options.handoffSummary,
			});

			const agentResult = await this.retryPolicy.execute(
				() =>
					adapter.sendPrompt(
						ensured.session,
						{
							taskId: options.task.taskId,
							prompt,
							workspaceRoot: options.workspaceRoot,
							model: implCfg.model,
							agent: implCfg.agent,
							timeoutMs: this.config.orchestration.implementerTimeoutMs,
						},
						{ onEvent: options.onEvent, signal: options.signal },
					),
				{ signal: options.signal },
			);

			const raw = agentResult.structuredOutput ?? agentResult.outputText;
			const result: ImplementationResult =
				typeof raw === "string"
					? extractAndValidateJson(raw, ImplementationResultSchema, "ImplementationResult")
					: ImplementationResultSchema.parse(raw);

			const verifications = await this.runVerifications(
				options.task.verificationCommands,
				options.workspaceRoot,
				options.signal,
			);

			return { result, verifications, handoffNotice: ensured.handoffNotice };
		} finally {
			this.concurrency.releaseImplementer();
			this.locks.release(options.workspaceRoot, options.task.taskId);
		}
	}

	async runVerifications(
		commands: readonly string[],
		cwd: string,
		signal?: AbortSignal,
	): Promise<VerificationEvidence[]> {
		const evidences: VerificationEvidence[] = [];
		for (const cmdLine of commands) {
			const validated = validateVerificationCommand(
				cmdLine,
				this.config.security.allowedVerificationCommands,
			);
			if (!validated.valid || !validated.executable || !validated.args) {
				evidences.push({
					command: cmdLine,
					exitCode: null,
					output: "",
					rejectedReason: validated.reason,
				});
				continue;
			}

			const res = await runOneShotProcess({
				command: validated.executable,
				args: validated.args,
				cwd,
				timeoutMs: 120_000,
				signal,
			});

			evidences.push({
				command: cmdLine,
				exitCode: res.code,
				output: `${res.stdout}\n${res.stderr}`.trim().slice(0, 8000),
			});
		}
		return evidences;
	}
}
