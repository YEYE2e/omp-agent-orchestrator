import { runOneShotProcess } from "../../transport/process";
import type { AgentAvailability, AgentCapabilities } from "../contracts";

export async function detectAntigravityAvailability(binaryPath = "agy"): Promise<AgentAvailability> {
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
				reason: res.stderr.trim() || `agy --version exited with code ${String(res.code)}`,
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

export async function listAntigravityModels(binaryPath = "agy"): Promise<string[]> {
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
			.filter((line) => line.length > 0 && !line.startsWith("Fetching"))
			.map((line) => line.split(/\s+/)[0] ?? "")
			.filter(Boolean);
	} catch {
		return [];
	}
}

export const DEFAULT_ANTIGRAVITY_CAPABILITIES: AgentCapabilities = {
	supportsAcp: true,
	supportsHeadlessStream: true,
	supportsHeadlessOnce: true,
	supportsSessionResume: true,
	supportsSessionClose: true,
	supportsModelSelection: true,
	supportsStreamingEvents: true,
	supportsPermissionRequests: true,
	supportsCancellation: true,
	supportsJsonSchema: true,
	readOnlyEnforceable: false,
	protocolVersion: 1,
};
