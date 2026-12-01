import * as fs from "node:fs";
import * as path from "node:path";

const PROTECTED_PATH_SEGMENTS = [
	".env",
	".git",
	"id_rsa",
	"id_ed25519",
	".pem",
	".key",
	".p12",
	".pfx",
	"credentials",
	"auth.json",
	"oauth",
	"secrets",
];

const SHELL_METACHARS = /[;&|`$><\r\n]/;

const DANGEROUS_GIT_SUBCOMMANDS = [
	/\bgit\s+reset\s+--hard\b/i,
	/\bgit\s+clean\s+-[a-z]*f/i,
	/\bgit\s+push\s+.*(--force|-f)\b/i,
	/\bgit\s+branch\s+-D\b/i,
	/\bgit\s+worktree\s+remove\s+--force\b/i,
	/\bgit\s+rebase\b/i,
];

function resolveExistingOrNearestParent(targetPath: string): string {
	const resolved = path.resolve(targetPath);
	try {
		return fs.realpathSync(resolved);
	} catch {
		const parent = path.dirname(resolved);
		if (parent === resolved) return resolved;
		const resolvedParent = resolveExistingOrNearestParent(parent);
		return path.join(resolvedParent, path.basename(resolved));
	}
}

export function isPathInsideWorkspace(workspaceRoot: string, candidatePath: string): {
	valid: boolean;
	canonicalPath: string;
	reason?: string;
} {
	const canonicalRoot = resolveExistingOrNearestParent(workspaceRoot);
	const absoluteCandidate = path.isAbsolute(candidatePath)
		? candidatePath
		: path.join(canonicalRoot, candidatePath);
	const canonicalCandidate = resolveExistingOrNearestParent(absoluteCandidate);

	const rel = path.relative(canonicalRoot, canonicalCandidate);
	if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
		return { valid: true, canonicalPath: canonicalCandidate };
	}
	return {
		valid: false,
		canonicalPath: canonicalCandidate,
		reason: `Path escapes workspace root: ${candidatePath}`,
	};
}

export function isProtectedPath(candidatePath: string): boolean {
	const normalized = candidatePath.replace(/\\/g, "/").toLowerCase();
	const parts = normalized.split("/");
	return parts.some((part) =>
		PROTECTED_PATH_SEGMENTS.some((seg) => part === seg || part.startsWith(`${seg}.`) || part.endsWith(seg)),
	);
}

export function validateVerificationCommand(
	commandLine: string,
	allowedExecutables: readonly string[],
): { valid: boolean; executable?: string; args?: string[]; reason?: string } {
	const trimmed = commandLine.trim();
	if (!trimmed) return { valid: false, reason: "Empty verification command" };
	if (SHELL_METACHARS.test(trimmed)) {
		return { valid: false, reason: "Verification command contains disallowed shell metacharacters" };
	}
	for (const pattern of DANGEROUS_GIT_SUBCOMMANDS) {
		if (pattern.test(trimmed)) {
			return { valid: false, reason: "Verification command matches a destructive git operation" };
		}
	}

	const tokens = splitCommandTokens(trimmed);
	const executable = tokens[0];
	if (!executable) return { valid: false, reason: "Missing executable in command" };

	const baseExec = path.basename(executable).replace(/\.(exe|cmd|bat)$/i, "").toLowerCase();
	const allowed = allowedExecutables.map((e) => e.toLowerCase());
	if (!allowed.includes(baseExec)) {
		return {
			valid: false,
			reason: `Executable '${baseExec}' is not in allowedVerificationCommands`,
		};
	}

	return {
		valid: true,
		executable,
		args: tokens.slice(1),
	};
}

function splitCommandTokens(input: string): string[] {
	const tokens: string[] = [];
	let current = "";
	let quote: "'" | '"' | null = null;

	for (let i = 0; i < input.length; i++) {
		const ch = input[i]!;
		if (quote) {
			if (ch === quote) {
				quote = null;
			} else {
				current += ch;
			}
			continue;
		}
		if (ch === "'" || ch === '"') {
			quote = ch;
			continue;
		}
		if (/\s/.test(ch)) {
			if (current.length > 0) {
				tokens.push(current);
				current = "";
			}
			continue;
		}
		current += ch;
	}
	if (current.length > 0) tokens.push(current);
	return tokens;
}
