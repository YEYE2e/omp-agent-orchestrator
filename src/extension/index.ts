import { registerOrchMessageRenderers } from "../ui/message-renderer";
import { registerOrchCommands } from "./commands";
import { createInputRouter } from "./input-router";
import { OrchestratorRuntime } from "./lifecycle";
import type { OmpExtensionAPI } from "./omp-types";

export default function ompAgentOrchestratorExtension(pi: OmpExtensionAPI): void {
	const runtime = new OrchestratorRuntime(pi, process.cwd());

	registerOrchMessageRenderers(pi);
	registerOrchCommands(pi, runtime);

	const router = createInputRouter({
		getExtensionMode: () => runtime.extensionMode,
		onExternalUserPrompt: (text) => {
			void runtime.handleExternalChatAsync(text);
		},
	});

	pi.on("input", (event, ctx) => {
		runtime.updateContext(ctx);
		return router(event);
	});

	pi.on("session_start", (_event, ctx) => {
		runtime.updateContext(ctx);
		runtime.refreshUi();
	});

	pi.on("session_switch", (_event, ctx) => {
		runtime.updateContext(ctx);
		runtime.refreshUi();
	});

	pi.on("session_shutdown", async () => {
		await runtime.shutdown();
	});
}
