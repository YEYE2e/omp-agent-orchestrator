import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type {
	AgentAvailability,
	AgentCapabilities,
	AgentEvent,
	AgentProvider,
	AgentResult,
	AgentSession,
	AgentTask,
	CreateSessionOptions,
	ExternalAgentAdapter,
	ResumeSessionOptions,
} from "../../src/adapters/contracts";
import { AcpConnection, mapAcpSessionUpdate } from "../../src/adapters/acp-shared";
import { AdapterRegistry } from "../../src/adapters/registry";
import { DEFAULT_ORCHESTRATOR_CONFIG } from "../../src/config/defaults";
import { EventBus } from "../../src/observability/event-bus";
import { MetricsTracker } from "../../src/observability/metrics";
import { OrchestrationEngine } from "../../src/orchestration/engine";
import { DefaultPermissionBroker } from "../../src/security/permissions";
import { SessionManager } from "../../src/sessions/manager";
import { AtomicStateStore } from "../../src/sessions/persistence";
import { runOneShotProcess } from "../../src/transport/process";

const fixturePath = path.resolve(import.meta.dir, "..", "fixtures", "mock-acp-agent.ts");

class MockAcpSubprocessAdapter implements ExternalAgentAdapter {
	private readonly conns = new Map<string, { conn: AcpConnection; session: AgentSession; chunks: string[] }>();

	constructor(readonly provider: AgentProvider) {}

	async detectAvailability(): Promise<AgentAvailability> {
		return { available: true, version: "mock-1.0" };
	}
	async getVersion(): Promise<string | null> {
		return "mock-1.0";
	}
	async getCapabilities(): Promise<AgentCapabilities> {
		return {
			supportsAcp: true,
			supportsHeadlessStream: false,
			supportsHeadlessOnce: false,
			supportsSessionResume: true,
			supportsSessionClose: true,
			supportsModelSelection: false,
			supportsStreamingEvents: true,
			supportsPermissionRequests: true,
			supportsCancellation: true,
			supportsJsonSchema: false,
			readOnlyEnforceable: false,
		};
	}
	async listModels(): Promise<string[]> {
		return ["mock-model"];
	}
	async createSession(options: CreateSessionOptions): Promise<AgentSession> {
		const scenario =
			options.role === "coordinator"
				? "e2e_coord"
				: options.role === "reviewer"
					? "e2e_review"
					: "e2e_impl";

		const prevScenario = process.env.MOCK_ACP_SCENARIO;
		const prevWorkdir = process.env.MOCK_WORKDIR;
		process.env.MOCK_ACP_SCENARIO = scenario;
		process.env.MOCK_WORKDIR = options.workspaceRoot;

		const chunks: string[] = [];
		const conn = new AcpConnection(
			this.provider,
			"bun",
			["run", fixturePath],
			options.workspaceRoot,
			options.permissionBroker,
			options.role,
			(method, params) => {
				if (method === "session/update") {
					const events = mapAcpSessionUpdate("pending", params);
					for (const ev of events) {
						if (ev.type === "text_delta") chunks.push(ev.text);
						options.onEvent?.(ev);
					}
				}
			},
		);

		if (prevScenario === undefined) delete process.env.MOCK_ACP_SCENARIO;
		else process.env.MOCK_ACP_SCENARIO = prevScenario;
		if (prevWorkdir === undefined) delete process.env.MOCK_WORKDIR;
		else process.env.MOCK_WORKDIR = prevWorkdir;

		await conn.initialize();
		const res = await conn.newSession({ cwd: options.workspaceRoot });
		const now = new Date().toISOString();
		const session: AgentSession = {
			sessionId: res.sessionId,
			provider: this.provider,
			role: options.role,
			transport: "acp",
			workspaceRoot: options.workspaceRoot,
			modelRequested: null,
			modelEffective: "mock-model",
			status: "ready",
			resumable: true,
			createdAt: now,
			lastActiveAt: now,
		};
		this.conns.set(session.sessionId, { conn, session, chunks });
		return session;
	}
	async resumeSession(options: ResumeSessionOptions): Promise<AgentSession> {
		return this.createSession(options);
	}
	async sendPrompt(
		session: AgentSession,
		task: AgentTask,
		options?: { onEvent?: (event: AgentEvent) => void; signal?: AbortSignal },
	): Promise<AgentResult> {
		const entry = this.conns.get(session.sessionId)!;
		entry.chunks.length = 0;
		const res = await entry.conn.prompt(session.sessionId, task.prompt, { signal: options?.signal });
		return {
			sessionId: session.sessionId,
			provider: this.provider,
			role: session.role,
			transport: "acp",
			status: "completed",
			stopReason: res.stopReason ?? "end_turn",
			outputText: entry.chunks.join(""),
			modelEffective: "mock-model",
			durationMs: 10,
		};
	}
	async cancelTurn(): Promise<void> {}
	async closeSession(sessionId: string): Promise<void> {
		const entry = this.conns.get(sessionId);
		if (entry) {
			this.conns.delete(sessionId);
			await entry.conn.dispose();
		}
	}
	getSessionStatus(sessionId: string): AgentSession | undefined {
		return this.conns.get(sessionId)?.session;
	}
	async dispose(): Promise<void> {
		for (const id of [...this.conns.keys()]) {
			await this.closeSession(id);
		}
	}
}

describe("E2E: Full Multi-Agent Workflow in Isolated Git Repo", () => {
	test("Plan -> Approve -> Worktree -> Implement (bug) -> Review (CHANGES_REQUIRED) -> Fix -> Review (APPROVED) -> Completed", async () => {
		const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), "orch-e2e-"));
		await runOneShotProcess({ command: "git", args: ["init"], cwd: repoDir });
		await runOneShotProcess({ command: "git", args: ["config", "user.email", "test@example.com"], cwd: repoDir });
		await runOneShotProcess({ command: "git", args: ["config", "user.name", "Test"], cwd: repoDir });
		fs.writeFileSync(path.join(repoDir, "README.md"), "# Test Repo\n");
		await runOneShotProcess({ command: "git", args: ["add", "."], cwd: repoDir });
		await runOneShotProcess({ command: "git", args: ["commit", "-m", "init"], cwd: repoDir });

		const adapters = new AdapterRegistry();
		adapters.register(new MockAcpSubprocessAdapter("antigravity"));
		adapters.register(new MockAcpSubprocessAdapter("opencode"));

		const config = structuredClone(DEFAULT_ORCHESTRATOR_CONFIG);
		config.orchestration.defaultMode = "delegated";
		config.persistence.stateDir = path.join(repoDir, ".omp-orchestrator", "state");

		const store = new AtomicStateStore(path.join(config.persistence.stateDir, "state.json"));
		const sessions = new SessionManager(store, adapters);
		const eventBus = new EventBus();
		const metrics = new MetricsTracker();
		const broker = new DefaultPermissionBroker("strict-deny");

		const engine = new OrchestrationEngine(config, adapters, sessions, eventBus, metrics, repoDir, broker);

		const view = await engine.runWorkflow({
			userRequest: "Create sum helper",
			mode: "delegated",
			autoApproveForTest: true,
		});

		expect(view.state).toBe("COMPLETED");
		expect(view.reviewRound).toBe(1);
		expect(view.lastReview?.verdict).toBe("APPROVED");
		expect(view.worktree).not.toBeNull();
		// Verify main branch working tree was NOT modified directly
		expect(fs.existsSync(path.join(repoDir, "src", "sum.ts"))).toBe(false);
		// Verify worktree has the fixed implementation
		expect(fs.readFileSync(path.join(view.worktree!.worktreePath, "src", "sum.ts"), "utf8")).toContain("a + b");

		// Verify coordinator and reviewer sessions are strictly isolated
		const coordSession = sessions.registry.get(view.workflowId, "coordinator", "antigravity");
		const revSession = sessions.registry.get(view.workflowId, "reviewer", "antigravity");
		expect(coordSession).toBeDefined();
		expect(revSession).toBeDefined();
		expect(coordSession!.remoteSessionId).not.toBe(revSession!.remoteSessionId);

		await adapters.disposeAll();
		fs.rmSync(repoDir, { recursive: true, force: true });
	});
});
