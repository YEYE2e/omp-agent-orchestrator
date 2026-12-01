import { describe, expect, test } from "bun:test";
import * as path from "node:path";
import { AcpConnection } from "../../src/adapters/acp-shared";
import { DefaultPermissionBroker } from "../../src/security/permissions";
import { createInputRouter } from "../../src/extension/input-router";
import type { ExtensionMode } from "../../src/config/schema";

const fixturePath = path.resolve(import.meta.dir, "..", "fixtures", "mock-acp-agent.ts");

describe("Integration: ACP Connection over ManagedProcess", () => {
	test("initializes, creates session, streams chunks, and closes cleanly", async () => {
		const chunks: string[] = [];
		const broker = new DefaultPermissionBroker("strict-deny");
		const conn = new AcpConnection(
			"antigravity",
			"bun",
			["run", fixturePath],
			process.cwd(),
			broker,
			"coordinator",
			(method, params) => {
				if (method === "session/update") {
					const p = params as { update?: { content?: { text?: string } } };
					if (p.update?.content?.text) chunks.push(p.update.content.text);
				}
			},
		);

		const init = await conn.initialize(5000);
		expect(init.protocolVersion).toBe(1);

		const sess = await conn.newSession({ cwd: process.cwd() });
		expect(sess.sessionId).toContain("mock-sess-");

		const res = await conn.prompt(sess.sessionId, "hi", { timeoutMs: 5000 });
		expect(res.stopReason).toBe("end_turn");
		expect(chunks.join("")).toBe("Hello world!");

		await conn.closeSession(sess.sessionId);
		await conn.dispose();
	});

	test("routes server-initiated permission requests to PermissionBroker without auto-approving", async () => {
		let seenTitle = "";
		const broker = new DefaultPermissionBroker("interactive", async (req) => {
			seenTitle = req.title;
			return { outcome: "denied", reason: "user denied" };
		});

		const orig = process.env.MOCK_ACP_SCENARIO;
		process.env.MOCK_ACP_SCENARIO = "permission";
		try {
			const conn = new AcpConnection(
				"antigravity",
				"bun",
				["run", fixturePath],
				process.cwd(),
				broker,
				"implementer",
			);
			await conn.initialize(5000);
			const sess = await conn.newSession({ cwd: process.cwd() });
			await conn.prompt(sess.sessionId, "edit file", { timeoutMs: 5000 });
			expect(seenTitle).toBe("Write file");
			await conn.dispose();
		} finally {
			if (orig === undefined) delete process.env.MOCK_ACP_SCENARIO;
			else process.env.MOCK_ACP_SCENARIO = orig;
		}
	});
});

describe("Integration: OMP Input Router (external-agent mode)", () => {
	test("consumes user prompts in external-agent mode while passing slash commands through", async () => {
		let mode: ExtensionMode = "external-agent";
		const dispatched: string[] = [];
		const router = createInputRouter({
			getExtensionMode: () => mode,
			onExternalUserPrompt: (text) => dispatched.push(text),
		});

		const userPrompt = router({ type: "input", text: "Analyze this repo", source: "interactive" });
		expect(userPrompt).toEqual({ handled: true });

		const slashCmd = router({ type: "input", text: "/orch status", source: "interactive" });
		expect(slashCmd).toBeUndefined();

		mode = "native";
		const nativePrompt = router({ type: "input", text: "Hello OMP", source: "interactive" });
		expect(nativePrompt).toBeUndefined();

		await new Promise((r) => setTimeout(r, 10));
		expect(dispatched).toEqual(["Analyze this repo"]);
	});
});
