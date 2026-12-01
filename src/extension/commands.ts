import type { ExtensionMode, OrchestrationMode } from "../config/schema";
import { formatDoctorReport, runDoctor } from "../doctor/doctor";
import type { OrchestratorRuntime } from "./lifecycle";
import type { OmpAutocompleteItem, OmpExtensionAPI, OmpExtensionContext } from "./omp-types";

const SUBCOMMANDS = [
	"start",
	"chat",
	"plan",
	"approve",
	"status",
	"agents",
	"tasks",
	"review",
	"pause",
	"resume",
	"cancel",
	"history",
	"logs",
	"config",
	"doctor",
	"mode",
	"models",
	"diff",
	"escalate",
	"help",
] as const;

export function registerOrchCommands(pi: OmpExtensionAPI, runtime: OrchestratorRuntime): void {
	pi.registerCommand("orch", {
		description: "OMP Agent Orchestrator (Antigravity Coordinator/Reviewer + OpenCode Implementer)",
		getArgumentCompletions: (prefix: string): OmpAutocompleteItem[] | null => {
			const trimmed = prefix.trimStart().toLowerCase();
			if (trimmed.includes(" ")) return null;
			return SUBCOMMANDS.filter((s) => s.startsWith(trimmed)).map((s) => ({
				value: s,
				label: `/orch ${s}`,
			}));
		},
		handler: async (rawArgs: string, ctx: OmpExtensionContext) => {
			const trimmed = rawArgs.trim();
			const spaceIdx = trimmed.indexOf(" ");
			const sub = (spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx)).toLowerCase() || "help";
			const rest = spaceIdx === -1 ? "" : trimmed.slice(spaceIdx + 1).trim();

			runtime.updateContext(ctx);

			switch (sub) {
				case "help": {
					runtime.postControllerMessage([
						`OMP Agent Orchestrator Commands:`,
						`  /orch start <prompt>     Start a multi-agent workflow`,
						`  /orch plan <prompt>      Generate an execution plan only`,
						`  /orch chat <message>     Send a direct message to Antigravity Coordinator`,
						`  /orch approve            Approve pending plan or final integration`,
						`  /orch status             Show current workflow status`,
						`  /orch agents             Show active external agent sessions`,
						`  /orch tasks              List tasks in the current plan`,
						`  /orch cancel             Cancel active workflow (asks confirmation)`,
						`  /orch mode <fast|delegated|orchestrated|native|external-agent>`,
						`  /orch models             Discover available Antigravity & OpenCode models`,
						`  /orch diff               Show real git diff for the active workflow`,
						`  /orch pause / resume     Pause or resume task dispatching`,
						`  /orch escalate <prompt>  Explicitly escalate a prompt to Codex CLI (opt-in)`,
						`  /orch doctor             Verify local binaries, ACP, Git, and config`,
						`  /orch config             Show effective configuration`,
						`  /orch logs               Show recent orchestrator events`,
						`  /orch history            Show persisted workflows`,
					].join("\n"));
					return;
				}
				case "doctor": {
					const report = await runDoctor({
						workspaceRoot: runtime.workspaceRoot,
						config: runtime.config,
					});
					runtime.postControllerMessage(formatDoctorReport(report));
					return;
				}
				case "status": {
					const view = runtime.engine.getView();
					runtime.postControllerMessage(
						`Workflow: ${view.workflowId} | Mode: ${view.mode} | State: ${view.state} | Pending: ${view.pendingApproval ?? "none"}`,
					);
					runtime.refreshUi();
					return;
				}
				case "tasks": {
					const view = runtime.engine.getView();
					if (view.tasks.length === 0) {
						runtime.postControllerMessage("No tasks in current workflow.");
						return;
					}
					runtime.postControllerMessage(
						view.tasks.map((t) => `- [${t.status}] ${t.taskId}: ${t.title}`).join("\n"),
					);
					return;
				}
				case "agents": {
					const sessions = runtime.sessions.registry.listAll();
					if (sessions.length === 0) {
						runtime.postControllerMessage("No external agent sessions recorded.");
						return;
					}
					runtime.postControllerMessage(
						sessions
							.map((s) => `- ${s.role} (${s.provider}/${s.transport}) session=${s.remoteSessionId} status=${s.status}`)
							.join("\n"),
					);
					return;
				}
				case "approve": {
					const ok = runtime.engine.approvePending(true);
					runtime.postControllerMessage(ok ? "Approved pending gate." : "No pending approval gate.");
					runtime.refreshUi();
					return;
				}
				case "cancel": {
					if (ctx.hasUI) {
						const confirmed = await ctx.ui.confirm("Cancel Workflow", "Cancel the active orchestrator workflow?");
						if (!confirmed) return;
					}
					await runtime.engine.cancelWorkflow("Cancelled via /orch cancel");
					runtime.postControllerMessage("Workflow cancelled.");
					runtime.refreshUi();
					return;
				}
				case "mode": {
					if (!rest) {
						runtime.postControllerMessage(
							`Current profile=${runtime.engine.getView().mode}, extensionMode=${runtime.extensionMode}`,
						);
						return;
					}
					if (rest === "native" || rest === "external-agent") {
						runtime.setExtensionMode(rest as ExtensionMode);
						runtime.postControllerMessage(`Extension input mode set to '${rest}'.`);
					} else if (rest === "fast" || rest === "delegated" || rest === "orchestrated") {
						runtime.engine.setMode(rest as OrchestrationMode);
						runtime.postControllerMessage(`Orchestration profile set to '${rest}'.`);
					} else {
						runtime.postControllerMessage(`Unknown mode '${rest}'.`);
					}
					runtime.refreshUi();
					return;
				}
				case "models": {
					const [agyModels, ocModels] = await Promise.all([
						runtime.adapters.get("antigravity").listModels(),
						runtime.adapters.get("opencode").listModels(),
					]);
					runtime.postControllerMessage(
						[
							`Antigravity models (${agyModels.length}): ${agyModels.slice(0, 12).join(", ") || "(none)"}`,
							`OpenCode models (${ocModels.length}): ${ocModels.slice(0, 12).join(", ") || "(none)"}`,
						].join("\n"),
					);
					return;
				}
				case "config": {
					runtime.postControllerMessage(JSON.stringify(runtime.config, null, 2));
					return;
				}
				case "logs": {
					const recent = runtime.eventBus.getRecentEvents(20);
					runtime.postControllerMessage(
						recent.map((e) => `${e.timestamp} [${e.severity}] ${e.eventType}`).join("\n") || "No events yet.",
					);
					return;
				}
				case "history": {
					const wfs = runtime.sessions.listWorkflows();
					runtime.postControllerMessage(
						wfs.map((w) => `- ${w.workflowId} [${w.state}] ${w.objective}`).join("\n") || "No workflow history.",
					);
					return;
				}
				case "start": {
					if (!rest) {
						runtime.postControllerMessage("Usage: /orch start <prompt>");
						return;
					}
					void runtime.startWorkflowAsync(rest, false);
					return;
				}
				case "plan": {
					if (!rest) {
						runtime.postControllerMessage("Usage: /orch plan <prompt>");
						return;
					}
					void runtime.startWorkflowAsync(rest, true);
					return;
				}
				case "chat": {
					if (!rest) {
						runtime.postControllerMessage("Usage: /orch chat <message>");
						return;
					}
					void runtime.handleExternalChatAsync(rest);
					return;
				}
				case "diff": {
					const diff = await runtime.engine.getActiveDiff();
					runtime.postControllerMessage(diff.trim() ? diff.slice(0, 12_000) : "No git diff in active workspace/worktree.");
					return;
				}
				case "pause": {
					const ok = runtime.engine.pauseWorkflow();
					runtime.postControllerMessage(ok ? "Workflow paused." : "Cannot pause in current state.");
					runtime.refreshUi();
					return;
				}
				case "resume": {
					const ok = runtime.engine.resumeWorkflow();
					runtime.postControllerMessage(ok ? "Workflow resumed." : "Workflow is not paused.");
					runtime.refreshUi();
					return;
				}
				case "escalate": {
					if (!rest) {
						runtime.postControllerMessage("Usage: /orch escalate <prompt>");
						return;
					}
					if (ctx.hasUI) {
						const ok = await ctx.ui.confirm(
							"Codex Escalation",
							"Invoke Codex CLI (uses your OpenAI/ChatGPT Plus subscription)?",
						);
						if (!ok) return;
					}
					void runtime.handleCodexEscalationAsync(rest);
					return;
				}
				default:
					runtime.postControllerMessage(`Unknown subcommand '${sub}'. Run /orch help for usage.`);
			}
		},
	});
}
