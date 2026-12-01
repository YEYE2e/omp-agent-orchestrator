import * as path from "node:path";
import { loadOrchestratorConfig } from "../config/loader";
import { TaskGraph } from "../orchestration/task-graph";
import { PlanSchema } from "../schemas/plan";
import { redactSecrets } from "../security/redaction";
import { AtomicStateStore } from "../sessions/persistence";
import { NdjsonParser } from "../transport/ndjson";
import { getGitDiff } from "../workspace/git";

export interface McpToolDefinition {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
}

export const WORKFLOW_MCP_TOOLS: readonly McpToolDefinition[] = [
	{
		name: "get_workflow_status",
		description: "Return persisted workflow snapshots and active session isolation metadata.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
	{
		name: "list_tasks",
		description: "List tasks and statuses from the latest persisted workflow plan.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
	},
	{
		name: "validate_plan",
		description: "Validate an ExecutionPlan JSON object against PlanSchema and TaskGraph DAG cycle rules.",
		inputSchema: {
			type: "object",
			properties: { plan: { type: "object" } },
			required: ["plan"],
			additionalProperties: false,
		},
	},
	{
		name: "get_git_diff",
		description: "Return the redacted read-only git diff for the current workspace.",
		inputSchema: {
			type: "object",
			properties: { baseCommit: { type: "string" } },
			additionalProperties: false,
		},
	},
];

export async function handleMcpRequest(
	msg: Record<string, unknown>,
	workspaceRoot: string,
): Promise<Record<string, unknown> | null> {
	const id = msg.id;
	const method = typeof msg.method === "string" ? msg.method : "";
	const params = (typeof msg.params === "object" && msg.params !== null ? msg.params : {}) as Record<string, unknown>;

	if (method === "notifications/initialized") {
		return null;
	}

	if (method === "initialize") {
		return {
			jsonrpc: "2.0",
			id,
			result: {
				protocolVersion: "2024-11-05",
				serverInfo: { name: "omp-agent-orchestrator-mcp", version: "0.1.0" },
				capabilities: { tools: {} },
			},
		};
	}

	if (method === "tools/list") {
		return {
			jsonrpc: "2.0",
			id,
			result: { tools: WORKFLOW_MCP_TOOLS },
		};
	}

	if (method === "tools/call") {
		const name = String(params.name ?? "");
		const args = (typeof params.arguments === "object" && params.arguments !== null ? params.arguments : {}) as Record<
			string,
			unknown
		>;

		const { config } = loadOrchestratorConfig({ workspaceRoot });
		const statePath = path.isAbsolute(config.persistence.stateDir)
			? path.join(config.persistence.stateDir, "orchestrator-state.json")
			: path.join(workspaceRoot, config.persistence.stateDir, "orchestrator-state.json");
		const store = new AtomicStateStore(statePath);

		if (name === "get_workflow_status") {
			const loaded = store.load();
			return {
				jsonrpc: "2.0",
				id,
				result: {
					content: [{ type: "text", text: JSON.stringify(loaded.state, null, 2) }],
				},
			};
		}

		if (name === "list_tasks") {
			const loaded = store.load();
			const latest = loaded.state.workflows[loaded.state.workflows.length - 1];
			const plan = latest?.planJson as { tasks?: unknown[] } | undefined;
			return {
				jsonrpc: "2.0",
				id,
				result: {
					content: [{ type: "text", text: JSON.stringify(plan?.tasks ?? [], null, 2) }],
				},
			};
		}

		if (name === "validate_plan") {
			const parsed = PlanSchema.safeParse(args.plan);
			if (!parsed.success) {
				return {
					jsonrpc: "2.0",
					id,
					result: {
						isError: true,
						content: [
							{
								type: "text",
								text: `Invalid plan schema: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
							},
						],
					},
				};
			}
			try {
				new TaskGraph(parsed.data.tasks);
			} catch (err) {
				return {
					jsonrpc: "2.0",
					id,
					result: {
						isError: true,
						content: [{ type: "text", text: `Invalid task graph: ${err instanceof Error ? err.message : String(err)}` }],
					},
				};
			}
			return {
				jsonrpc: "2.0",
				id,
				result: {
					content: [{ type: "text", text: JSON.stringify({ valid: true, taskCount: parsed.data.tasks.length }) }],
				},
			};
		}

		if (name === "get_git_diff") {
			const baseCommit = typeof args.baseCommit === "string" ? args.baseCommit : undefined;
			const diff = redactSecrets(await getGitDiff(workspaceRoot, baseCommit));
			return {
				jsonrpc: "2.0",
				id,
				result: {
					content: [{ type: "text", text: diff.slice(0, 24_000) || "(no diff)" }],
				},
			};
		}

		return {
			jsonrpc: "2.0",
			id,
			error: { code: -32601, message: `Unknown tool: ${name}` },
		};
	}

	return {
		jsonrpc: "2.0",
		id,
		error: { code: -32601, message: `Unsupported method: ${method}` },
	};
}

if (import.meta.main) {
	const workspaceRoot = process.cwd();
	const parser = new NdjsonParser({
		onMessage: (raw) => {
			if (typeof raw !== "object" || raw === null) return;
			void handleMcpRequest(raw as Record<string, unknown>, workspaceRoot).then((response) => {
				if (response) {
					process.stdout.write(JSON.stringify(response) + "\n");
				}
			});
		},
	});
	process.stdin.on("data", (chunk: Buffer) => parser.push(chunk));
	process.stdin.on("end", () => parser.flush());
}
