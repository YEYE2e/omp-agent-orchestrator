import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DEFAULT_ORCHESTRATOR_CONFIG } from "../src/config/defaults";
import { getGlobalConfigPath } from "../src/config/loader";
import { formatDoctorReport, runDoctor } from "../src/doctor/doctor";

const dryRun = process.argv.includes("--dry-run");
const repoRoot = path.resolve(import.meta.dir, "..");
const targetDir = path.join(os.homedir(), ".omp", "agent", "extensions", "omp-agent-orchestrator");
const globalConfigPath = getGlobalConfigPath();

async function main() {
	console.log(`OMP Agent Orchestrator Installer${dryRun ? " (DRY RUN)" : ""}`);
	console.log(`Source: ${repoRoot}`);
	console.log(`Target: ${targetDir}`);

	const report = await runDoctor({
		workspaceRoot: repoRoot,
		config: DEFAULT_ORCHESTRATOR_CONFIG,
	});
	console.log("\n" + formatDoctorReport(report) + "\n");

	if (dryRun) {
		console.log(`[dry-run] Would link/copy extension into ${targetDir}`);
		console.log(`[dry-run] Would preserve or initialize ${globalConfigPath}`);
		return;
	}

	fs.mkdirSync(path.dirname(targetDir), { recursive: true });
	if (fs.existsSync(targetDir)) {
		fs.rmSync(targetDir, { recursive: true, force: true });
	}

	// Copy extension package cleanly without node_modules/.git/.omp-orchestrator
	fs.mkdirSync(targetDir, { recursive: true });
	for (const entry of ["package.json", "tsconfig.json", "LICENSE", "README.md"]) {
		const src = path.join(repoRoot, entry);
		if (fs.existsSync(src)) fs.copyFileSync(src, path.join(targetDir, entry));
	}
	fs.cpSync(path.join(repoRoot, "src"), path.join(targetDir, "src"), { recursive: true });
	if (fs.existsSync(path.join(repoRoot, "node_modules"))) {
		fs.cpSync(path.join(repoRoot, "node_modules"), path.join(targetDir, "node_modules"), {
			recursive: true,
		});
	}

	if (!fs.existsSync(globalConfigPath)) {
		fs.mkdirSync(path.dirname(globalConfigPath), { recursive: true });
		fs.writeFileSync(globalConfigPath, JSON.stringify(DEFAULT_ORCHESTRATOR_CONFIG, null, 2), "utf8");
		console.log(`Created default global config at ${globalConfigPath}`);
	} else {
		console.log(`Preserved existing global config at ${globalConfigPath}`);
	}

	console.log(`Installed OMP Agent Orchestrator successfully.`);
}

void main();
