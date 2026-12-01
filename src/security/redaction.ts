const SECRET_PATTERNS: readonly RegExp[] = [
	/\b(sk-[A-Za-z0-9_-]{16,})\b/g,
	/\b(AIza[0-9A-Za-z_-]{20,})\b/g,
	/\b(ghp_[0-9A-Za-z]{20,})\b/g,
	/\b(github_pat_[0-9A-Za-z_]{20,})\b/g,
	/\b(xox[baprs]-[0-9A-Za-z-]{10,})\b/g,
	/\b(ya29\.[0-9A-Za-z_-]{20,})\b/g,
	/(Bearer\s+[A-Za-z0-9._-]{16,})/gi,
	/((?:api[_-]?key|token|secret|password|passwd|auth|credential)["'\s:=]+)([^\s"',;]{6,})/gi,
];

const SENSITIVE_KEYS = new Set([
	"apikey",
	"api_key",
	"token",
	"access_token",
	"refresh_token",
	"secret",
	"password",
	"authorization",
	"cookie",
	"credential",
	"credentials",
	"private_key",
]);

export function redactSecrets(input: string): string {
	let output = input;
	for (const pattern of SECRET_PATTERNS) {
		output = output.replace(pattern, (_match, group1, group2) => {
			if (typeof group2 === "string" && typeof group1 === "string") {
				return `${group1}[REDACTED]`;
			}
			return "[REDACTED]";
		});
	}
	return output;
}

export function redactObject(value: unknown, depth = 0): unknown {
	if (depth > 8) return "[MAX_DEPTH]";
	if (typeof value === "string") return redactSecrets(value);
	if (value === null || typeof value !== "object") return value;
	if (Array.isArray(value)) return value.map((item) => redactObject(item, depth + 1));

	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(value)) {
		if (SENSITIVE_KEYS.has(k.toLowerCase())) {
			out[k] = "[REDACTED]";
		} else {
			out[k] = redactObject(v, depth + 1);
		}
	}
	return out;
}
