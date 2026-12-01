import { OrchestratorConfigSchema, type OrchestratorConfig } from "./schema";

export const DEFAULT_ORCHESTRATOR_CONFIG: OrchestratorConfig = OrchestratorConfigSchema.parse({
	version: 1,
});
