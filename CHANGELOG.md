# Changelog

## 0.2.0 (2026-12-01)

- Hardened Antigravity & OpenCode ACP clients: native `session/set_mode` (`plan` for read-only roles), `session/set_config_option` (`model`), `configOptions` effective-model extraction, and 30s `session/new` timeout for OpenCode cold starts.
- Added post-turn Git read-only workspace guard (`src/workspace/readonly-guard.ts`) for Coordinator and Reviewer turns.
- Added parallel worktree task execution in `ORCHESTRATED` mode (`src/orchestration/engine.ts`) plus `/orch diff`, `/orch pause`, `/orch resume`, and live streaming progress messages.
- Implemented opt-in `CodexAdapter` (`codex exec` / `codex review`) with explicit confirmation via `/orch escalate <prompt>` and doctor check.
- Implemented policy-enforced local stdio MCP workflow server (`src/mcp/workflow-server.ts`, `bun run mcp:server`).

## 0.1.0 (2026-12-01)

- Initial MVP implementation of OMP Agent Orchestrator.
- Verified compatibility with `omp/19.4.0`, `agy 1.5.21`, `opencode v2.4.3`, `bun 1.4.3`, `node v24.20.0`, and `git 2.55.0.windows.5`.
- Implemented strict TypeScript transport layer (`ManagedProcess`, `NdjsonParser`, `JsonRpcClient`).
- Implemented official Antigravity (`agy acp`, `headless-stream`, `headless-once`) and OpenCode (`opencode acp`, `opencode run --format json`) adapters.
- Implemented deterministic 19-state orchestration engine, DAG task graph, retry/circuit-breaker policies, and Git worktree isolation.
- Implemented OMP extension (`/orch` commands, `input` hook routing for `external-agent` mode, custom message renderers, and TUI dashboard widgets).
