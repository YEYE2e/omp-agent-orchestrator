import * as fs from "node:fs";
import * as path from "node:path";
import { detectAntigravityAvailability } from "../adapters/antigravity/capabilities";
import { detectCodexAvailability } from "../adapters/codex/adapter";
import { detectOpenCodeAvailability } from "../adapters/opencode/capabilities";
import type { OrchestratorConfig } from "../config/schema";
import { runOneShotProcess } from "../transport/process";
import { inspectGitRepository } from "../workspace/git";

export type DiagnosticStatus =
	| "AVAILABLE"
	| "DEGRADED"
	| "UNSUPPORTED"
	| "NOT_INSTALLED"
	| "AUTH_REQUIRED"
	| "UNKNOWN";

export interface DiagnosticCheck {
	name: string;
	status: DiagnosticStatus;
	details: string;
	recommendation?: string;
}

export interface DoctorReport {
	timestamp: string;
	platform: string;
	checks: DiagnosticCheck[];
}

async function checkCommandVersion(cmd: string, args: string[]): Promise<{ ok: boolean; output: string }> {
	try {
		const res = await runOneShotProcess({
			command: cmd,
			args,
			cwd: process.cwd(),
			timeoutMs: 8000,
		});
		return { ok: res.code === 0, output: (res.stdout || res.stderr).trim() };
	} catch (err) {
		return { ok: false, output: err instanceof Error ? err.message : String(err) };
	}
}

export async function runDoctor(options: {
	workspaceRoot: string;
	config: OrchestratorConfig;
}): Promise<DoctorReport> {
	const checks: DiagnosticCheck[] = [];

	const [ompCheck, agyAvail, agyAcpHelp, ocAvail, ocAcpHelp, codexAvail, bunCheck, nodeCheck, gitStatus] =
		await Promise.all([
			checkCommandVersion("omp", ["--version"]),
			detectAntigravityAvailability(options.config.coordinator.binaryPath ?? "agy"),
			checkCommandVersion(options.config.coordinator.binaryPath ?? "agy", ["acp", "--help"]),
			detectOpenCodeAvailability(options.config.implementer.binaryPath ?? "opencode"),
			checkCommandVersion(options.config.implementer.binaryPath ?? "opencode", ["acp", "--help"]),
			detectCodexAvailability("codex"),
			checkCommandVersion("bun", ["--version"]),
			checkCommandVersion("node", ["--version"]),
			inspectGitRepository(options.workspaceRoot),
		]);

	checks.push({
		name: "OMP CLI",
		status: ompCheck.ok ? "AVAILABLE" : "NOT_INSTALLED",
		details: ompCheck.ok ? ompCheck.output : ompCheck.output || "omp not found in PATH",
	});

	checks.push({
		name: "Antigravity CLI",
		status: agyAvail.available ? "AVAILABLE" : "NOT_INSTALLED",
		details: agyAvail.available ? `v${agyAvail.version ?? "unknown"}` : agyAvail.reason ?? "agy not found",
		recommendation: agyAvail.available ? undefined : "Install official Antigravity CLI and authenticate via `agy`.",
	});

	checks.push({
		name: "Antigravity ACP",
		status: agyAvail.available ? (agyAcpHelp.ok ? "AVAILABLE" : "UNSUPPORTED") : "NOT_INSTALLED",
		details: agyAcpHelp.ok ? "agy acp --help verified" : agyAcpHelp.output,
	});

	checks.push({
		name: "OpenCode CLI",
		status: ocAvail.available ? "AVAILABLE" : "NOT_INSTALLED",
		details: ocAvail.available ? (ocAvail.version ?? "installed") : ocAvail.reason ?? "opencode not found",
		recommendation: ocAvail.available ? undefined : "Install OpenCode and authenticate via `opencode auth login`.",
	});

	checks.push({
		name: "OpenCode ACP",
		status: ocAvail.available ? (ocAcpHelp.ok ? "AVAILABLE" : "UNSUPPORTED") : "NOT_INSTALLED",
		details: ocAcpHelp.ok ? "opencode acp --help verified" : ocAcpHelp.output,
	});

	checks.push({
		name: "Codex CLI (Optional)",
		status: codexAvail.available ? "AVAILABLE" : "NOT_INSTALLED",
		details: codexAvail.available ? (codexAvail.version ?? "installed") : "Not installed (optional escalation provider)",
	});

	checks.push({
		name: "Bun Runtime",
		status: bunCheck.ok ? "AVAILABLE" : "NOT_INSTALLED",
		details: bunCheck.ok ? bunCheck.output : bunCheck.output,
	});

	checks.push({
		name: "Node.js Runtime",
		status: nodeCheck.ok ? "AVAILABLE" : "NOT_INSTALLED",
		details: nodeCheck.ok ? nodeCheck.output : nodeCheck.output,
	});

	checks.push({
		name: "Git & Worktrees",
		status: gitStatus.isGitRepo ? "AVAILABLE" : "DEGRADED",
		details: gitStatus.isGitRepo
			? `branch=${gitStatus.currentBranch ?? "detached"}, dirty=${String(gitStatus.isDirty)}, worktrees=${gitStatus.existingWorktrees.length}`
			: "Current workspace is not a Git repository; worktree isolation disabled.",
	});

	const stateDir = path.isAbsolute(options.config.persistence.stateDir)
		? options.config.persistence.stateDir
		: path.join(options.workspaceRoot, options.config.persistence.stateDir);
	let persistenceWritable = false;
	try {
		fs.mkdirSync(stateDir, { recursive: true });
		persistenceWritable = true;
	} catch {
		persistenceWritable = false;
	}

	checks.push({
		name: "Persistence Directory",
		status: persistenceWritable ? "AVAILABLE" : "DEGRADED",
		details: stateDir,
	});

	return {
		timestamp: new Date().toISOString(),
		platform: `${process.platform} (${process.arch})`,
		checks,
	};
}

export function formatDoctorReport(report: DoctorReport): string {
	const lines = [
		`OMP Agent Orchestrator — Doctor Report`,
		`Platform: ${report.platform} | Checked: ${report.timestamp}`,
		``,
	];
	for (const c of report.checks) {
		lines.push(`[${c.status.padEnd(13)}] ${c.name}: ${c.details}`);
		if (c.recommendation) {
			lines.push(`                -> ${c.recommendation}`);
		}
	}
	return lines.join("\n");
}
