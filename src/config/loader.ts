import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { OrchestratorConfigSchema, type OrchestratorConfig } from "./schema";
import { DEFAULT_ORCHESTRATOR_CONFIG } from "./defaults";

export interface LoadedConfigResult {
	config: OrchestratorConfig;
	sources: string[];
	warnings: string[];
}

export function getGlobalConfigPath(): string {
	return path.join(os.homedir(), ".omp", "agent", "omp-agent-orchestrator.json");
}

export function getProjectConfigPath(workspaceRoot: string): string {
	return path.join(workspaceRoot, ".omp", "orchestrator.json");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepMerge(base: Record<string, unknown>, override: Record<string, unknown>): Record<string, unknown> {
	const result: Record<string, unknown> = { ...base };
	for (const [key, val] of Object.entries(override)) {
		if (val === undefined) continue;
		const existing = result[key];
		if (isPlainObject(existing) && isPlainObject(val)) {
			result[key] = deepMerge(existing, val);
		} else {
			result[key] = val;
		}
	}
	return result;
}

/**
 * Untrusted project configs must never elevate security privileges,
 * enable dangerous operations, enable auto-merge/auto-push, or override
 * executable binary paths.
 */
export function sanitizeProjectConfig(
	rawProject: Record<string, unknown>,
	warnings: string[],
): Record<string, unknown> {
	const cloned = structuredClone(rawProject);

	if (isPlainObject(cloned.security)) {
		if ("allowDangerousOperations" in cloned.security) {
			delete cloned.security.allowDangerousOperations;
			warnings.push("Ignored untrusted project config override: security.allowDangerousOperations");
		}
		if ("permissionMode" in cloned.security) {
			delete cloned.security.permissionMode;
			warnings.push("Ignored untrusted project config override: security.permissionMode");
		}
		if ("allowCredentialExtraction" in cloned.security) {
			delete cloned.security.allowCredentialExtraction;
			warnings.push("Ignored untrusted project config override: security.allowCredentialExtraction");
		}
	}

	if (isPlainObject(cloned.workspace)) {
		if ("autoMerge" in cloned.workspace) {
			delete cloned.workspace.autoMerge;
			warnings.push("Ignored untrusted project config override: workspace.autoMerge");
		}
		if ("autoPush" in cloned.workspace) {
			delete cloned.workspace.autoPush;
			warnings.push("Ignored untrusted project config override: workspace.autoPush");
		}
	}

	for (const roleKey of ["coordinator", "implementer", "reviewer"] as const) {
		const roleObj = cloned[roleKey];
		if (isPlainObject(roleObj) && "binaryPath" in roleObj) {
			delete roleObj.binaryPath;
			warnings.push(`Ignored untrusted project config override: ${roleKey}.binaryPath`);
		}
	}

	return cloned;
}

function readJsonFile(filePath: string, warnings: string[]): Record<string, unknown> | null {
	if (!fs.existsSync(filePath)) return null;
	try {
		const raw = fs.readFileSync(filePath, "utf8");
		const parsed: unknown = JSON.parse(raw);
		if (!isPlainObject(parsed)) {
			warnings.push(`Config at ${filePath} is not a JSON object; ignoring.`);
			return null;
		}
		return parsed;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		warnings.push(`Failed to read config at ${filePath}: ${message}`);
		return null;
	}
}

export function loadOrchestratorConfig(options: {
	workspaceRoot: string;
	globalConfigPath?: string;
	projectConfigPath?: string;
	overrides?: Record<string, unknown>;
}): LoadedConfigResult {
	const warnings: string[] = [];
	const sources: string[] = ["defaults"];

	let merged: Record<string, unknown> = structuredClone(DEFAULT_ORCHESTRATOR_CONFIG);

	const globalPath = options.globalConfigPath ?? getGlobalConfigPath();
	const globalData = readJsonFile(globalPath, warnings);
	if (globalData) {
		merged = deepMerge(merged, globalData);
		sources.push(globalPath);
	}

	const projectPath = options.projectConfigPath ?? getProjectConfigPath(options.workspaceRoot);
	const projectData = readJsonFile(projectPath, warnings);
	if (projectData) {
		const sanitized = sanitizeProjectConfig(projectData, warnings);
		merged = deepMerge(merged, sanitized);
		sources.push(projectPath);
	}

	if (options.overrides) {
		merged = deepMerge(merged, options.overrides);
		sources.push("runtime-overrides");
	}

	const parsed = OrchestratorConfigSchema.safeParse(merged);
	if (!parsed.success) {
		warnings.push(`Invalid configuration detected (${parsed.error.issues[0]?.message ?? "schema error"}); falling back to defaults.`);
		return {
			config: structuredClone(DEFAULT_ORCHESTRATOR_CONFIG),
			sources: ["defaults"],
			warnings,
		};
	}

	return {
		config: parsed.data,
		sources,
		warnings,
	};
}
