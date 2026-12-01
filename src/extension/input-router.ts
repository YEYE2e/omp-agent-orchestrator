import type { ExtensionMode } from "../config/schema";
import type { OmpInputEvent, OmpInputEventResult } from "./omp-types";

export interface InputRouterCallbacks {
	getExtensionMode(): ExtensionMode;
	onExternalUserPrompt(text: string): void;
}

/**
 * Routes OMP interactive/rpc input.
 * In `external-agent` mode, non-command user prompts are intercepted and
 * dispatched asynchronously to Antigravity while returning `{ handled: true }`
 * immediately so OMP's native LLM loop is never invoked and handler timeout is respected.
 */
export function createInputRouter(callbacks: InputRouterCallbacks) {
	return (event: OmpInputEvent): OmpInputEventResult | void => {
		if (callbacks.getExtensionMode() !== "external-agent") {
			return undefined;
		}

		const trimmed = event.text.trim();
		if (!trimmed) return undefined;

		// Preserve slash commands (/orch, /help, etc.), bash (!), and python ($) prefixes.
		if (trimmed.startsWith("/") || trimmed.startsWith("!") || trimmed.startsWith("$")) {
			return undefined;
		}

		queueMicrotask(() => {
			callbacks.onExternalUserPrompt(trimmed);
		});

		return { handled: true };
	};
}
