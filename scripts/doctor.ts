import { loadOrchestratorConfig } from "../src/config/loader";
import { formatDoctorReport, runDoctor } from "../src/doctor/doctor";

async function main() {
	const workspaceRoot = process.cwd();
	const { config, warnings } = loadOrchestratorConfig({ workspaceRoot });
	if (warnings.length > 0) {
		console.warn("Config warnings:\n" + warnings.map((w) => `- ${w}`).join("\n") + "\n");
	}
	const report = await runDoctor({ workspaceRoot, config });
	console.log(formatDoctorReport(report));
}

void main();
