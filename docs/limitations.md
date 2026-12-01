# Limitations

1. **OMP Startup Provider Requirement**: OMP's own interactive startup checks for a configured OMP model/provider if you use native OMP turns; however, once in `external-agent` mode, user prompts are intercepted by `pi.on("input")` (`{ handled: true }`) and trigger zero native OMP LLM calls.
2. **Read-Only Enforcement**: Antigravity Coordinator and Reviewer sessions set ACP `mode: "plan"` natively (plus `--sandbox`), and `planner.ts` / `reviewer.ts` enforce a post-turn Git dirty-signature guard (`assertWorkspaceUnmodified`) that fails fast on any unexpected file write. Full OS-level filesystem sandboxing still depends on host OS and `agy` sandbox support.
3. **Codex Escalation**: `CodexAdapter` is available as an explicit opt-in provider (`/orch escalate <prompt>` or configured role) using `codex exec` / `codex review` (one-shot CLI; session resume is not supported in one-shot mode).
4. **Local MCP Workflow Server**: Implemented as a read-only/validation stdio MCP server (`bun run mcp:server`) exposing `get_workflow_status`, `list_tasks`, `validate_plan`, and redacted `get_git_diff`. Dynamic remote task dispatch via MCP remains gated behind the deterministic engine.
