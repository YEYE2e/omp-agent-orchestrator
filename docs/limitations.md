# Limitations

1. **OMP Startup Provider Requirement**: OMP's own interactive startup checks for a configured OMP model/provider if you use native OMP turns; however, once in `external-agent` mode, user prompts are intercepted by `pi.on("input")` (`{ handled: true }`) and trigger zero native OMP LLM calls.
2. **Read-only Enforcement**: Antigravity Coordinator/Reviewer read-only behavior is enforced via `--sandbox` / `--mode plan` where supported and prompt contracts; runtime filesystem sandboxing depends on the host OS and `agy` flags.
3. **Codex Adapter**: `AgentProvider` includes `"codex"` in the type contract and config schema, but no Codex runtime adapter is implemented in the MVP.
4. **MCP Workflow Server**: Planned for post-MVP; the deterministic engine currently drives all dispatches directly.
