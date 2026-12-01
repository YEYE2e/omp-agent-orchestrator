import type { z } from "zod";
import { ExecutionError } from "../adapters/contracts";

export function extractAndValidateJson<T>(rawText: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, label: string): T {
	const trimmed = rawText.trim();
	const candidates: string[] = [];

	const fenceRegex = /```(?:json)?\s*\r?\n([\s\S]*?)```/gi;
	let match: RegExpExecArray | null;
	while ((match = fenceRegex.exec(trimmed)) !== null) {
		if (match[1]) candidates.push(match[1].trim());
	}

	candidates.push(trimmed);

	const firstBrace = trimmed.indexOf("{");
	const lastBrace = trimmed.lastIndexOf("}");
	if (firstBrace !== -1 && lastBrace > firstBrace) {
		candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
	}

	let lastError = "No valid JSON found";
	for (const candidate of candidates) {
		try {
			const parsed: unknown = JSON.parse(candidate);
			const result = schema.safeParse(parsed);
			if (result.success) {
				return result.data;
			}
			lastError = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
		} catch (err) {
			lastError = err instanceof Error ? err.message : String(err);
		}
	}

	throw new ExecutionError("INVALID_OUTPUT", `Invalid ${label} JSON: ${lastError}`, {
		retryable: false,
	});
}
