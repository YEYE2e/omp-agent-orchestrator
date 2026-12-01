import * as path from "node:path";
import { AntigravityAdapter } from "../adapters/antigravity/adapter";
import { CodexAdapter } from "../adapters/codex/adapter";
import { OpenCodeAdapter } from "../adapters/opencode/adapter";
import { AdapterRegistry } from "../adapters/registry";
import { loadOrchestratorConfig } from "../config/loader";
import type { ExtensionMode, OrchestratorConfig } from "../config/schema";
import { EventBus } from "../observability/event-bus";
import { MetricsTracker } from "../observability/metrics";
import { OrchestrationEngine } from "../orchestration/engine";
import { DefaultPermissionBroker } from "../security/permissions";
import { SessionManager } from "../sessions/manager";
import { AtomicStateStore } from "../sessions/persistence";
import { renderDashboardLines } from "../ui/dashboard";
import { promptOmpPermission } from "../ui/permission-dialog";
import { formatStatusBadge } from "../ui/status";
import type { OmpExtensionAPI, OmpExtensionContext } from "./omp-types";

export class OrchestratorRuntime {
	readonly config: OrchestratorConfig;
	readonly adapters: AdapterRegistry;
	readonly eventBus: EventBus;
	readonly metrics: MetricsTracker;
	readonly sessions: SessionManager;
	readonly engine: OrchestrationEngine;
	extensionMode: ExtensionMode;
	private currentCtx: OmpExtensionContext | null = null;

	constructor(
		private readonly pi: OmpExtensionAPI,
		readonly workspaceRoot: string,
	) {
		const loaded = loadOrchestratorConfig({ workspaceRoot });
		this.config = loaded.config;
		this.extensionMode = this.config.mode;

		this.adapters = new AdapterRegistry();
		this.adapters.register(new AntigravityAdapter(this.config.coordinator.binaryPath));
		this.adapters.register(new OpenCodeAdapter(this.config.implementer.binaryPath));
		this.adapters.register(new CodexAdapter());

		this.eventBus = new EventBus();
		this.metrics = new MetricsTracker();

		const statePath = path.isAbsolute(this.config.persistence.stateDir)
			? path.join(this.config.persistence.stateDir, "orchestrator-state.json")
			: path.join(workspaceRoot, this.config.persistence.stateDir, "orchestrator-state.json");
		const store = new AtomicStateStore(statePath);
		this.sessions = new SessionManager(store, this.adapters);

		const permissionBroker = new DefaultPermissionBroker(
			this.config.security.permissionMode,
			(req) => promptOmpPermission(this.currentCtx?.ui, req),
		);

		this.engine = new OrchestrationEngine(
			this.config,
			this.adapters,
			this.sessions,
			this.eventBus,
			this.metrics,
			workspaceRoot,
			permissionBroker,
		);
	}

	updateContext(ctx: OmpExtensionContext): void {
		this.currentCtx = ctx;
	}

	setExtensionMode(mode: ExtensionMode): void {
		this.extensionMode = mode;
		this.refreshUi();
	}

	postControllerMessage(text: string): void {
		this.pi.sendMessage(
			{ customType: "orch-controller", content: text, display: true },
			{ triggerTurn: false },
		);
	}

	postAgentMessage(customType: "orch-coordinator" | "orch-implementer" | "orch-reviewer" | "orch-error", text: string): void {
		this.pi.sendMessage(
			{ customType, content: text, display: true },
			{ triggerTurn: false },
		);
	}

	refreshUi(): void {
		if (!this.currentCtx?.hasUI) return;
		const view = this.engine.getView();
		this.currentCtx.ui.setStatus("omp-orch", formatStatusBadge(view, this.extensionMode));
		this.currentCtx.ui.setWidget(
			"omp-orch-dashboard",
			view.state === "IDLE" ? undefined : renderDashboardLines(view, { verbosity: this.config.ui.verbosity }),
			{ placement: "aboveEditor" },
		);
	}

	async startWorkflowAsync(prompt: string, planOnly: boolean): Promise<void> {
		this.postControllerMessage(`Starting workflow (${planOnly ? "plan-only" : this.engine.getView().mode})...`);
		this.refreshUi();
		try {
			const view = await this.engine.runWorkflow({
				userRequest: prompt,
				planOnly,
				onEvent: () => this.refreshUi(),
			});
			this.refreshUi();
			this.postControllerMessage(
				`Workflow ${view.workflowId} reached state: ${view.state}${view.errorMessage ? ` (${view.errorMessage})` : ""}`,
			);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			this.postAgentMessage("orch-error", `Workflow error: ${msg}`);
			this.refreshUi();
		}
	}

	async handleExternalChatAsync(prompt: string): Promise<void> {
		if (this.currentCtx?.hasUI) {
			this.currentCtx.ui.setWorkingMessage("Antigravity Coordinator thinking...");
		}
		try {
			const reply = await this.engine.chatWithCoordinator(prompt, (ev) => {
				if (!this.currentCtx?.hasUI) return;
				if (ev.type === "tool_call") {
					this.currentCtx.ui.setWorkingMessage(`Antigravity tool: ${ev.title} (${ev.status})`);
				} else if (ev.type === "text_delta") {
					this.currentCtx.ui.setWorkingMessage("Antigravity Coordinator streaming response...");
				}
			});
			this.postAgentMessage("orch-coordinator", reply || "(empty response)");
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			this.postAgentMessage("orch-error", `Coordinator error: ${msg}`);
		} finally {
			if (this.currentCtx?.hasUI) {
				this.currentCtx.ui.setWorkingMessage(undefined);
			}
			this.refreshUi();
		}
	}

	async handleCodexEscalationAsync(prompt: string): Promise<void> {
		if (this.currentCtx?.hasUI) {
			this.currentCtx.ui.setWorkingMessage("Codex escalation running (explicit opt-in)...");
		}
		try {
			const adapter = this.adapters.get("codex");
			const session = await adapter.createSession({
				role: "implementer",
				workspaceRoot: this.workspaceRoot,
				permissionBroker: {
					requestPermission: async () => ({ outcome: "denied", reason: "No interactive permissions in CLI mode" }),
				},
			});
			const res = await adapter.sendPrompt(session, {
				taskId: `codex-esc-${Date.now()}`,
				prompt,
				workspaceRoot: this.workspaceRoot,
			});
			this.postAgentMessage("orch-implementer", `[Codex Escalation]\n${res.outputText || "(empty response)"}`);
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			this.postAgentMessage("orch-error", `Codex escalation error: ${msg}`);
		} finally {
			if (this.currentCtx?.hasUI) {
				this.currentCtx.ui.setWorkingMessage(undefined);
			}
		}
	}

	async shutdown(): Promise<void> {
		await this.adapters.disposeAll();
	}
}
