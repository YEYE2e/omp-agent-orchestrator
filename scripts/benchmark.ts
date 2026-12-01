import { runOneShotProcess } from "../src/transport/process";

interface BenchmarkResult {
	name: string;
	ok: boolean;
	durationMs: number;
	details: string;
}

async function measureHandshake(name: string, command: string, args: string[]): Promise<BenchmarkResult> {
	const t0 = performance.now();
	try {
		const res = await runOneShotProcess({
			command,
			args,
			cwd: process.cwd(),
			timeoutMs: 10_000,
			stdinText:
				JSON.stringify({
					jsonrpc: "2.0",
					id: 1,
					method: "initialize",
					params: {
						protocolVersion: 1,
						clientInfo: { name: "omp-bench", version: "0.1.0" },
						clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
					},
				}) + "\n",
		});
		const durationMs = Math.round(performance.now() - t0);
		return {
			name,
			ok: res.stdout.includes('"protocolVersion"'),
			durationMs,
			details: `exit=${String(res.code)}, bytes=${res.stdout.length}`,
		};
	} catch (err) {
		return {
			name,
			ok: false,
			durationMs: Math.round(performance.now() - t0),
			details: err instanceof Error ? err.message : String(err),
		};
	}
}

async function main() {
	console.log("OMP Agent Orchestrator — Transport Startup Benchmark (Zero-Inference)");
	const results = [
		await measureHandshake("Antigravity ACP initialize", "agy", ["acp"]),
		await measureHandshake("OpenCode ACP initialize", "opencode", ["acp"]),
	];
	for (const r of results) {
		console.log(`- ${r.name}: ${r.ok ? "OK" : "FAIL"} in ${r.durationMs}ms (${r.details})`);
	}
}

void main();
