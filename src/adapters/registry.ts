import {
	ExecutionError,
	type AgentCapabilities,
	type AgentProvider,
	type ExternalAgentAdapter,
} from "./contracts";

export class AdapterRegistry {
	private readonly adapters = new Map<AgentProvider, ExternalAgentAdapter>();

	register(adapter: ExternalAgentAdapter): void {
		this.adapters.set(adapter.provider, adapter);
	}

	get(provider: AgentProvider): ExternalAgentAdapter {
		const adapter = this.adapters.get(provider);
		if (!adapter) {
			throw new ExecutionError("UNSUPPORTED_CAPABILITY", `No adapter registered for provider '${provider}'`, {
				provider,
				retryable: false,
			});
		}
		return adapter;
	}

	has(provider: AgentProvider): boolean {
		return this.adapters.has(provider);
	}

	listProviders(): AgentProvider[] {
		return [...this.adapters.keys()];
	}

	assertCapability(
		provider: AgentProvider,
		capabilities: AgentCapabilities,
		flag: keyof AgentCapabilities,
		label: string,
	): void {
		if (!capabilities[flag]) {
			throw new ExecutionError(
				"UNSUPPORTED_CAPABILITY",
				`Provider '${provider}' does not support capability '${label}'`,
				{ provider, retryable: false },
			);
		}
	}

	async disposeAll(): Promise<void> {
		for (const adapter of this.adapters.values()) {
			await adapter.dispose();
		}
	}
}
