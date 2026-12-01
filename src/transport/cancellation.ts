export type CancellationReason =
	| "user_requested"
	| "timeout"
	| "workflow_aborted"
	| "session_shutdown"
	| "parent_cancelled";

export function createLinkedAbortController(parent?: AbortSignal): {
	controller: AbortController;
	cleanup: () => void;
} {
	const controller = new AbortController();
	if (!parent) {
		return { controller, cleanup: () => {} };
	}

	if (parent.aborted) {
		controller.abort(parent.reason ?? "parent_cancelled");
		return { controller, cleanup: () => {} };
	}

	const onAbort = () => {
		controller.abort(parent.reason ?? "parent_cancelled");
	};
	parent.addEventListener("abort", onAbort, { once: true });

	return {
		controller,
		cleanup: () => {
			parent.removeEventListener("abort", onAbort);
		},
	};
}
