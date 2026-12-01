export interface OmpInputEvent {
	type: "input";
	text: string;
	images?: unknown[];
	source: "interactive" | "rpc" | "extension";
}

export interface OmpInputEventResult {
	handled?: boolean;
	text?: string;
	images?: unknown[];
}

export interface OmpExtensionUIContext {
	select(title: string, options: string[]): Promise<string | undefined>;
	confirm(title: string, message: string): Promise<boolean>;
	approve?(prompt: { full: string; compact: string }): Promise<"once" | "session" | "deny" | Record<string, unknown>>;
	notify(message: string, type?: "info" | "warning" | "error"): void;
	setStatus(key: string, text: string | undefined): void;
	setWorkingMessage(message?: string): void;
	setWidget(
		key: string,
		content: string[] | undefined,
		options?: { placement?: "aboveEditor" | "belowEditor" },
	): void;
}

export interface OmpExtensionContext {
	cwd: string;
	hasUI: boolean;
	ui: OmpExtensionUIContext;
}

export interface OmpAutocompleteItem {
	value: string;
	label: string;
	description?: string;
}

export interface OmpCustomMessagePayload {
	customType: string;
	content: string;
	display: boolean;
	details?: unknown;
}

export interface OmpExtensionAPI {
	logger?: {
		debug(msg: string, meta?: Record<string, unknown>): void;
		info(msg: string, meta?: Record<string, unknown>): void;
		warn(msg: string, meta?: Record<string, unknown>): void;
		error(msg: string, meta?: Record<string, unknown>): void;
	};
	zod?: unknown;
	on(event: "input", handler: (event: OmpInputEvent, ctx: OmpExtensionContext) => Promise<OmpInputEventResult | void> | OmpInputEventResult | void): void;
	on(event: "session_start" | "session_switch" | "session_shutdown", handler: (event: unknown, ctx: OmpExtensionContext) => Promise<void> | void): void;
	registerCommand(
		name: string,
		options: {
			description?: string;
			getArgumentCompletions?: (prefix: string) => OmpAutocompleteItem[] | null;
			handler: (args: string, ctx: OmpExtensionContext) => Promise<void>;
		},
	): void;
	registerMessageRenderer?(
		customType: string,
		renderer: (message: { content: unknown; details?: unknown }) => unknown,
	): void;
	registerTool?(tool: {
		name: string;
		label: string;
		description: string;
		parameters: unknown;
		execute: (
			toolCallId: string,
			params: Record<string, unknown>,
			onUpdate: unknown,
			ctx: OmpExtensionContext,
			signal?: AbortSignal,
		) => Promise<{ content: Array<{ type: "text"; text: string }>; details?: unknown }>;
	}): void;
	sendMessage(
		message: OmpCustomMessagePayload,
		options?: { triggerTurn?: boolean; deliverAs?: "steer" | "followUp" | "nextTurn" | "aside" },
	): void;
	appendEntry?(customType: string, data?: unknown): void;
}
