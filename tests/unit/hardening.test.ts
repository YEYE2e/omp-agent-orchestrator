import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { CodexAdapter } from "../../src/adapters/codex/adapter";
import { extractEffectiveModel } from "../../src/adapters/acp-shared";
import { handleMcpRequest } from "../../src/mcp/workflow-server";
import { assertWorkspaceUnmodified, captureDirtySignature } from "../../src/workspace/readonly-guard";
import { runOneShotProcess } from "../../src/transport/process";

describe("Unit: Hardening (Read-Only Guard, ACP Model Extraction, MCP Server, Codex)", () => {
	test("extractEffectiveModel reads both models.currentModelId and configOptions", () => {
		expect(
			extractEffectiveModel({
				sessionId: "s1",
				models: { currentModelId: "gemini-4-neon-high" },
			}),
		).toBe("gemini-4-neon-high");

		expect(
			extractEffectiveModel({
				sessionId: "s2",
				configOptions: [{ id: "model", category: "model", currentValue: "opencode/seaglass-alpha-free" }],
			}),
		).toBe("opencode/seaglass-alpha-free");
	});

	test("read-only workspace guard detects unexpected file creation", async () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orch-ro-"));
		await runOneShotProcess({ command: "git", args: ["init"], cwd: tmp });
		await runOneShotProcess({ command: "git", args: ["config", "user.email", "t@e.com"], cwd: tmp });
		await runOneShotProcess({ command: "git", args: ["config", "user.name", "T"], cwd: tmp });
		fs.writeFileSync(path.join(tmp, "a.txt"), "hello\n");
		await runOneShotProcess({ command: "git", args: ["add", "."], cwd: tmp });
		await runOneShotProcess({ command: "git", args: ["commit", "-m", "init"], cwd: tmp });

		const before = await captureDirtySignature(tmp);
		await expect(assertWorkspaceUnmodified(tmp, before, "coordinator")).resolves.toBeUndefined();

		fs.writeFileSync(path.join(tmp, "sneaky.txt"), "edited\n");
		await expect(assertWorkspaceUnmodified(tmp, before, "coordinator")).rejects.toThrow("Read-only violation");

		fs.rmSync(tmp, { recursive: true, force: true });
	});

	test("local MCP workflow server handles initialize, tools/list, and validate_plan", async () => {
		const init = await handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, process.cwd());
		expect((init?.result as { serverInfo?: { name?: string } })?.serverInfo?.name).toBe("omp-agent-orchestrator-mcp");

		const list = await handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, process.cwd());
		const tools = (list?.result as { tools?: Array<{ name: string }> })?.tools ?? [];
		expect(tools.map((t) => t.name)).toContain("validate_plan");

		const badPlan = await handleMcpRequest(
			{
				jsonrpc: "2.0",
				id: 3,
				method: "tools/call",
				params: { name: "validate_plan", arguments: { plan: { schemaVersion: 1 } } },
			},
			process.cwd(),
		);
		expect((badPlan?.result as { isError?: boolean })?.isError).toBe(true);
	});

	test("Codex adapter reports explicit unsupported error on resumeSession", async () => {
		const codex = new CodexAdapter("codex");
		await expect(
			codex.resumeSession({
				sessionId: "x",
				role: "implementer",
				workspaceRoot: process.cwd(),
				permissionBroker: { requestPermission: async () => ({ outcome: "denied" }) },
			}),
		).rejects.toThrow("does not support session resume");
	});
});
