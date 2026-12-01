import { describe, expect, test } from "bun:test";
import * as path from "node:path";
import { runOneShotProcess } from "../../src/transport/process";

const initPayload =
	JSON.stringify({
		jsonrpc: "2.0",
		id: 1,
		method: "initialize",
		params: {
			protocolVersion: 1,
			clientInfo: { name: "omp-contract-test", version: "0.1.0" },
			clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
		},
	}) + "\n";

describe("Contract: Real Installed Binaries (Zero-Inference)", () => {
	test("Antigravity ACP server completes initialize handshake", async () => {
		const res = await runOneShotProcess({
			command: "agy",
			args: ["acp"],
			cwd: process.cwd(),
			timeoutMs: 10_000,
			stdinText: initPayload,
		});
		expect(res.stdout).toContain("Antigravity ACP Server");
		expect(res.stdout).toContain('"protocolVersion":1');
	});

	test("OpenCode ACP server completes initialize handshake", async () => {
		const res = await runOneShotProcess({
			command: "opencode",
			args: ["acp"],
			cwd: process.cwd(),
			timeoutMs: 10_000,
			stdinText: initPayload,
		});
		expect(res.stdout).toContain("OpenCode");
		expect(res.stdout).toContain('"protocolVersion":1');
	});

	test("OMP CLI accepts --extension flag for our extension entry", async () => {
		const extPath = path.resolve(import.meta.dir, "..", "..", "src", "extension", "index.ts");
		const res = await runOneShotProcess({
			command: "omp",
			args: ["--extension", extPath, "--help"],
			cwd: process.cwd(),
			timeoutMs: 10_000,
		});
		expect(res.code).toBe(0);
		expect(res.stdout).toContain("USAGE");
		expect(res.stdout).toContain("omp launch");
	});
});
