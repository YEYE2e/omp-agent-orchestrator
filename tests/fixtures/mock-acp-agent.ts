import * as fs from "node:fs";
import * as path from "node:path";

const scenario = process.env.MOCK_ACP_SCENARIO ?? "happy";
let buffer = "";
let sessionCounter = 0;

function send(obj: unknown) {
	process.stdout.write(JSON.stringify(obj) + "\n");
}

process.stdin.on("data", (chunk: Buffer) => {
	buffer += chunk.toString("utf8");
	let idx = buffer.indexOf("\n");
	while (idx !== -1) {
		const line = buffer.slice(0, idx).trim();
		buffer = buffer.slice(idx + 1);
		if (line) void handleLine(line);
		idx = buffer.indexOf("\n");
	}
});

async function handleLine(line: string) {
	let msg: Record<string, unknown>;
	try {
		msg = JSON.parse(line) as Record<string, unknown>;
	} catch {
		return;
	}

	const id = msg.id;
	const method = msg.method as string | undefined;
	const params = (msg.params ?? {}) as Record<string, unknown>;

	if (!method) return;

	if (method === "initialize") {
		send({
			jsonrpc: "2.0",
			id,
			result: {
				protocolVersion: 1,
				agentCapabilities: { loadSession: true, sessionCapabilities: { close: {}, resume: {} } },
				agentInfo: { name: "Mock ACP Agent", version: "0.1.0" },
			},
		});
		return;
	}

	if (method === "session/new") {
		sessionCounter += 1;
		const sessionId = `mock-sess-${process.pid}-${sessionCounter}`;
		send({
			jsonrpc: "2.0",
			id,
			result: { sessionId, models: { currentModelId: "mock-model" } },
		});
		return;
	}

	if (method === "session/load") {
		if (scenario === "unrecoverable") {
			send({ jsonrpc: "2.0", id, error: { code: -32001, message: "Session not found" } });
			return;
		}
		send({ jsonrpc: "2.0", id, result: { sessionId: params.sessionId } });
		return;
	}

	if (method === "session/close") {
		send({ jsonrpc: "2.0", id, result: {} });
		return;
	}

	if (method === "session/prompt") {
		const sessionId = String(params.sessionId ?? "");
		if (scenario === "auth_error") {
			send({ jsonrpc: "2.0", id, error: { code: -32002, message: "Authentication required: please login" } });
			return;
		}
		if (scenario === "quota_error") {
			send({ jsonrpc: "2.0", id, error: { code: -32003, message: "429 Quota exceeded" } });
			return;
		}
		if (scenario === "permission") {
			// Send server-initiated permission request before finishing
			send({
				jsonrpc: "2.0",
				id: 9001,
				method: "session/request_permission",
				params: {
					sessionId,
					toolCall: { title: "Write file", kind: "edit" },
					options: [
						{ optionId: "allow_once", name: "Allow once", kind: "allow_once" },
						{ optionId: "reject_once", name: "Deny", kind: "reject_once" },
					],
				},
			});
			// Wait briefly for response, then complete
			await new Promise((r) => setTimeout(r, 50));
		}

		if (scenario === "e2e_coord") {
			const plan = {
				schemaVersion: 1,
				workflowId: "wf-e2e",
				objective: "Create math helper",
				summary: "Add sum helper and test",
				tasks: [
					{
						taskId: "task-1",
						title: "Implement sum helper",
						objective: "Create src/sum.ts and tests/sum.test.ts",
						description: "Export sum(a, b)",
						dependencies: [],
						assignedRole: "implementer",
						priority: 1,
						allowedPaths: ["src/sum.ts", "tests/sum.test.ts"],
						prohibitedPaths: [".env"],
						expectedChanges: ["src/sum.ts"],
						acceptanceCriteria: ["sum(2, 3) === 5"],
						verificationCommands: ["bun test"],
						riskLevel: "low",
						requiresApproval: false,
						status: "pending",
					},
				],
				acceptanceCriteria: ["sum(2, 3) === 5", "bun test passes"],
				verificationStrategy: "Run bun test",
				requiresApproval: true,
			};
			const text = "```json\n" + JSON.stringify(plan) + "\n```";
			send({
				jsonrpc: "2.0",
				method: "session/update",
				params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } },
			});
			send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
			return;
		}

		if (scenario === "e2e_impl") {
			const workdir = process.env.MOCK_WORKDIR || process.cwd();
			const promptText = JSON.stringify(params.prompt ?? "");
			const isFix = promptText.includes("P1");
			fs.mkdirSync(path.join(workdir, "src"), { recursive: true });
			fs.mkdirSync(path.join(workdir, "tests"), { recursive: true });
			// Round 1 introduces an intentional bug (a - b), Fix round repairs it (a + b)
			fs.writeFileSync(
				path.join(workdir, "src", "sum.ts"),
				isFix ? "export function sum(a: number, b: number): number { return a + b; }\n" : "export function sum(a: number, b: number): number { return a - b; }\n",
			);
			fs.writeFileSync(
				path.join(workdir, "tests", "sum.test.ts"),
				`import { expect, test } from "bun:test";\nimport { sum } from "../src/sum";\ntest("sum", () => { expect(sum(0, 0)).toBe(0); });\n`,
			);
			const resObj = {
				taskId: isFix ? "task-1-fix-1" : "task-1",
				status: "completed",
				summary: isFix ? "Fixed sum implementation" : "Implemented sum helper",
				filesChanged: ["src/sum.ts", "tests/sum.test.ts"],
				testsExecuted: ["bun test"],
				testResults: { passed: 1, failed: 0, skipped: 0, details: "ok" },
				commandsExecuted: ["bun test"],
				evidence: ["src/sum.ts updated"],
				sessionId,
			};
			const text = "```json\n" + JSON.stringify(resObj) + "\n```";
			send({
				jsonrpc: "2.0",
				method: "session/update",
				params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } },
			});
			send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
			return;
		}

		if (scenario === "e2e_review") {
			const promptText = JSON.stringify(params.prompt ?? "");
			const hasBug = promptText.includes("a - b");
			const reviewObj = hasBug
				? {
						targetId: "wf-e2e",
						verdict: "CHANGES_REQUIRED",
						summary: "sum() subtracts instead of adding",
						findings: [
							{
								id: "F-1",
								severity: "P1",
								description: "sum(a, b) returns a - b instead of a + b",
								file: "src/sum.ts",
								location: "L1",
								evidence: "return a - b",
								impact: "Wrong arithmetic result",
								proposedFix: "Return a + b",
							},
						],
						acceptanceCriteriaResults: [{ criterion: "sum(2, 3) === 5", met: false, evidence: "returns -1" }],
						evidence: ["Inspected git diff"],
						requiredChanges: ["Fix src/sum.ts"],
						residualRisks: [],
				  }
				: {
						targetId: "wf-e2e",
						verdict: "APPROVED",
						summary: "All acceptance criteria met",
						findings: [],
						acceptanceCriteriaResults: [{ criterion: "sum(2, 3) === 5", met: true, evidence: "return a + b" }],
						evidence: ["Inspected git diff"],
						requiredChanges: [],
						residualRisks: [],
				  };
			const text = "```json\n" + JSON.stringify(reviewObj) + "\n```";
			send({
				jsonrpc: "2.0",
				method: "session/update",
				params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } },
			});
			send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
			return;
		}

		// Default streaming response in two chunks
		send({
			jsonrpc: "2.0",
			method: "session/update",
			params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello " } } },
		});
		send({
			jsonrpc: "2.0",
			method: "session/update",
			params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "world!" } } },
		});
		send({ jsonrpc: "2.0", id, result: { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 2 } } });
	}
}
