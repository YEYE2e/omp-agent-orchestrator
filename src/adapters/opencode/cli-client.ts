import { NdjsonParser } from "../../transport/ndjson";
import { runOneShotProcess } from "../../transport/process";
import { classifyRemoteError } from "../acp-shared";
import type { AgentEvent, AgentResult, AgentSession, AgentTask } from "../contracts";
import { mapOpenCodeJsonEvent } from "./event-mapper";

export class OpenCodeCliClient {
	constructor(private readonly binaryPath = "opencode") {}

	async runTask(
		session: AgentSession,
		task: AgentTask,
		options?: { onEvent?: (event: AgentEvent) => void; signal?: AbortSignal },
	): Promise<AgentResult> {
		const startedAt = Date.now();
		const args = ["run", "--format", "json", "--session", session.sessionId];

		const model = task.model ?? session.modelRequested;
		if (model) args.push("--model", model);
		if (task.agent) args.push("--agent", task.agent);
		args.push(task.prompt);

		const res = await runOneShotProcess({
			command: this.binaryPath,
			args,
			cwd: task.workspaceRoot,
			timeoutMs: task.timeoutMs ?? 600_000,
			signal: options?.signal,
		});

		const chunks: string[] = [];
		let errorMsg: string | undefined;

		const parser = new NdjsonParser({
			onMessage: (msg) => {
				const mapped = mapOpenCodeJsonEvent(session.sessionId, msg);
				for (const ev of mapped.events) {
					options?.onEvent?.(ev);
				}
				if (mapped.textPart) chunks.push(mapped.textPart);
				if (mapped.isError) errorMsg = mapped.errorMessage;
			},
		});
		parser.push(res.stdout);
		parser.flush();

		if (res.code !== 0 || errorMsg) {
			throw classifyRemoteError(
				"opencode",
				new Error(errorMsg || res.stderr.trim() || `opencode run exited with code ${String(res.code)}`),
			);
		}

		const outputText = chunks.length > 0 ? chunks.join("") : res.stdout.trim();
		options?.onEvent?.({ type: "turn_completed", sessionId: session.sessionId, stopReason: "end_turn" });

		return {
			sessionId: session.sessionId,
			provider: "opencode",
			role: session.role,
			transport: "cli",
			status: "completed",
			stopReason: "end_turn",
			outputText,
			modelEffective: session.modelEffective,
			tokens: { inputTokens: null, outputTokens: null },
			durationMs: Date.now() - startedAt,
		};
	}
}
