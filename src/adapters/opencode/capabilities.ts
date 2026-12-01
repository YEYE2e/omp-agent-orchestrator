import { runOneShotProcess } from "../../transport/process";
import type { AgentAvailability, AgentCapabilities } from "../contracts";

export async function detectOpenCodeAvailability(binaryPath = "opencode"): Promise<AgentAvailability> {
	try {
		const res = await runOneShotProcess({
			command: binaryPath,
			args: ["--version"],
			cwd: process.cwd(),
			timeoutMs: 8000,
		});
		if (res.code !== 0) {
			return {
				available: false,
				binaryPath,
				reason: res.stderr.trim() || `opencode --version exited with code ${String(res.code)}`,
			};
		}
		return {
			available: true,
			binaryPath,
			version: res.stdout.trim(),
		};
	} catch (err) {
		return {
			available: false,
			binaryPath,
			reason: err instanceof Error ? err.message : String(err),
		};
	}
}

export async function listOpenCodeModels(binaryPath = "opencode"): Promise<string[]> {
	try {
		const res = await runOneShotProcess({
			command: binaryPath,
			args: ["models"],
			cwd: process.cwd(),
			timeoutMs: 12_000,
		});
		if (res.code !== 0) return [];
		return res.stdout
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter((line) => line.length > 0 && line.includes("/"));
	} catch {
		return [];
	}
}

export const DEFAULT_OPENCODE_CAPABILITIES: AgentCapabilities = {
	supportsAcp: true,
	supportsHeadlessStream: false,
	supportsHeadlessOnce: true,
	supportsSessionResume: true,
	supportsSessionClose: true,
	supportsModelSelection: true,
	supportsStreamingEvents: true,
	supportsPermissionRequests: true,
	supportsCancellation: true,
	supportsJsonSchema: false,
	readOnlyEnforceable: false,
	protocolVersion: 1,
};
