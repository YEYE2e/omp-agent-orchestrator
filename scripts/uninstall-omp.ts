import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const dryRun = process.argv.includes("--dry-run");
const targetDir = path.join(os.homedir(), ".omp", "agent", "extensions", "omp-agent-orchestrator");

if (dryRun) {
	console.log(`[dry-run] Would remove ${targetDir} if present (preserving user global config).`);
} else if (fs.existsSync(targetDir)) {
	fs.rmSync(targetDir, { recursive: true, force: true });
	console.log(`Removed ${targetDir}. User global config preserved.`);
} else {
	console.log(`Extension directory not found at ${targetDir}.`);
}
