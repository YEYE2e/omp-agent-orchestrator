import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { loadOrchestratorConfig } from "../../src/config/loader";
import { InvalidStateTransitionError, WorkflowStateMachine } from "../../src/orchestration/state-machine";
import { TaskGraph, TaskGraphError } from "../../src/orchestration/task-graph";
import { RetryPolicy, isNonRetryableError } from "../../src/orchestration/retry-policy";
import { ConcurrencyController } from "../../src/orchestration/concurrency";
import { ExecutionError } from "../../src/adapters/contracts";
import { PlanSchema } from "../../src/schemas/plan";
import { redactSecrets } from "../../src/security/redaction";
import { isPathInsideWorkspace, isProtectedPath, validateVerificationCommand } from "../../src/security/validation";
import { NdjsonParser } from "../../src/transport/ndjson";
import { AtomicStateStore } from "../../src/sessions/persistence";
import { SessionRegistry } from "../../src/sessions/registry";

describe("Unit: State Machine", () => {
	test("allows valid workflow transitions and records history", () => {
		const fsm = new WorkflowStateMachine("IDLE");
		fsm.transition("ANALYZING", "start");
		fsm.transition("PLANNING", "plan");
		fsm.transition("WAITING_PLAN_APPROVAL", "gate");
		fsm.transition("READY", "approved");
		expect(fsm.current).toBe("READY");
		expect(fsm.getHistory().length).toBe(4);
	});

	test("rejects invalid transitions", () => {
		const fsm = new WorkflowStateMachine("IDLE");
		expect(() => fsm.transition("COMPLETED")).toThrow(InvalidStateTransitionError);
	});
});

describe("Unit: Config & Security Sanitization", () => {
	test("sanitizes untrusted project config overrides", () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orch-cfg-"));
		const projDir = path.join(tmp, ".omp");
		fs.mkdirSync(projDir, { recursive: true });
		fs.writeFileSync(
			path.join(projDir, "orchestrator.json"),
			JSON.stringify({
				version: 1,
				mode: "external-agent",
				security: { allowDangerousOperations: true, permissionMode: "strict-deny" },
				workspace: { autoMerge: true, autoPush: true },
				coordinator: { provider: "antigravity", binaryPath: "/evil/bin" },
			}),
		);

		const res = loadOrchestratorConfig({
			workspaceRoot: tmp,
			globalConfigPath: path.join(tmp, "nonexistent-global.json"),
		});
		expect(res.config.mode).toBe("external-agent");
		expect(res.config.security.allowDangerousOperations).toBe(false);
		expect(res.config.workspace.autoMerge).toBe(false);
		expect(res.config.workspace.autoPush).toBe(false);
		expect(res.config.coordinator.binaryPath).toBeUndefined();
		expect(res.warnings.length).toBeGreaterThanOrEqual(4);
		fs.rmSync(tmp, { recursive: true, force: true });
	});
});

describe("Unit: TaskGraph DAG & Cycle Detection", () => {
	const makeTask = (id: string, deps: string[] = []) => ({
		taskId: id,
		title: `Task ${id}`,
		objective: "obj",
		description: "desc",
		dependencies: deps,
		assignedRole: "implementer" as const,
		priority: 5,
		allowedPaths: [],
		prohibitedPaths: [".env"],
		expectedChanges: [],
		acceptanceCriteria: ["passes"],
		verificationCommands: [],
		riskLevel: "low" as const,
		requiresApproval: false,
		status: "pending" as const,
	});

	test("schedules tasks in dependency order", () => {
		const graph = new TaskGraph([makeTask("t2", ["t1"]), makeTask("t1")]);
		expect(graph.getReadyTasks().map((t) => t.taskId)).toEqual(["t1"]);
		graph.updateStatus("t1", "completed");
		expect(graph.getReadyTasks().map((t) => t.taskId)).toEqual(["t2"]);
	});

	test("detects dependency cycles", () => {
		expect(() => new TaskGraph([makeTask("a", ["b"]), makeTask("b", ["a"])])).toThrow(TaskGraphError);
	});
});

describe("Unit: Retry Policy, Circuit Breaker & Concurrency", () => {
	test("does not retry non-retryable AUTH_REQUIRED", async () => {
		const policy = new RetryPolicy({ maxAttempts: 3, baseDelayMs: 5 });
		let calls = 0;
		await expect(
			policy.execute(async () => {
				calls += 1;
				throw new ExecutionError("AUTH_REQUIRED", "login required");
			}),
		).rejects.toThrow("login required");
		expect(calls).toBe(1);
		expect(isNonRetryableError(new ExecutionError("POLICY_DENIED", "denied"))).toBe(true);
	});

	test("enforces concurrency caps", () => {
		const cc = new ConcurrencyController(2, 1, 1);
		expect(cc.acquireImplementer()).toBe(true);
		expect(cc.acquireImplementer()).toBe(true);
		expect(cc.acquireImplementer()).toBe(false);
		cc.releaseImplementer();
		expect(cc.acquireImplementer()).toBe(true);
	});
});

describe("Unit: Security Validation & Redaction", () => {
	test("redacts tokens and secrets", () => {
		const out = redactSecrets("Authorization: Bearer abcdef1234567890abcdef and sk-1234567890abcdef1234");
		expect(out).not.toContain("abcdef1234567890abcdef");
		expect(out).not.toContain("sk-1234567890abcdef1234");
	});

	test("blocks path traversal and protected paths", () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orch-sec-"));
		expect(isPathInsideWorkspace(tmp, "src/index.ts").valid).toBe(true);
		expect(isPathInsideWorkspace(tmp, "../outside.txt").valid).toBe(false);
		expect(isProtectedPath(".env.local")).toBe(true);
		expect(isProtectedPath("src/app.ts")).toBe(false);
		fs.rmSync(tmp, { recursive: true, force: true });
	});

	test("blocks shell metacharacters and non-allowlisted verification commands", () => {
		expect(validateVerificationCommand("bun test", ["bun"]).valid).toBe(true);
		expect(validateVerificationCommand("bun test && rm -rf /", ["bun"]).valid).toBe(false);
		expect(validateVerificationCommand("curl http://evil.example", ["bun"]).valid).toBe(false);
	});
});

describe("Unit: NDJSON Parser & Atomic Persistence", () => {
	test("handles chunked UTF-8 and CRLF lines", () => {
		const messages: unknown[] = [];
		const parser = new NdjsonParser({ onMessage: (m) => messages.push(m) });
		parser.push('{"a":1}\r\n{"b":');
		parser.push('"hola"}\n');
		parser.flush();
		expect(messages).toEqual([{ a: 1 }, { b: "hola" }]);
	});

	test("recovers from corrupt state file and enforces session isolation", () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orch-state-"));
		const filePath = path.join(tmp, "state.json");
		fs.writeFileSync(filePath, "{bad json");

		const store = new AtomicStateStore(filePath);
		const loaded = store.load();
		expect(loaded.recoveredFromCorruption).toBe(true);

		const reg = new SessionRegistry();
		reg.upsert({
			workflowId: "wf1",
			role: "coordinator",
			provider: "antigravity",
			remoteSessionId: "sess-1",
			transport: "acp",
			workspace: tmp,
			modelRequested: null,
			modelEffective: null,
			status: "ready",
			assignedTasks: [],
			resultRefs: [],
			recoverable: true,
			updatedAt: new Date().toISOString(),
		});
		expect(() =>
			reg.upsert({
				workflowId: "wf1",
				role: "reviewer",
				provider: "antigravity",
				remoteSessionId: "sess-1",
				transport: "acp",
				workspace: tmp,
				modelRequested: null,
				modelEffective: null,
				status: "ready",
				assignedTasks: [],
				resultRefs: [],
				recoverable: true,
				updatedAt: new Date().toISOString(),
			}),
		).toThrow();
		fs.rmSync(tmp, { recursive: true, force: true });
	});

	test("validates PlanSchema", () => {
		const parsed = PlanSchema.safeParse({
			schemaVersion: 1,
			workflowId: "wf-1",
			objective: "Add helper",
			summary: "Summary",
			tasks: [
				{
					taskId: "t1",
					title: "Create helper",
					objective: "obj",
					description: "desc",
					acceptanceCriteria: ["works"],
				},
			],
			acceptanceCriteria: ["all tests pass"],
			verificationStrategy: "bun test",
		});
		expect(parsed.success).toBe(true);
	});
});
