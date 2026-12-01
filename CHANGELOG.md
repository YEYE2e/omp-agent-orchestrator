# Changelog

## 0.1.0 (2026-12-01)

- Initial MVP implementation of OMP Agent Orchestrator.
- Verified compatibility with `omp/19.4.0`, `agy 1.5.21`, `opencode v2.4.3`, `bun 1.4.3`, `node v24.20.0`, and `git 2.55.0.windows.5`.
- Implemented strict TypeScript transport layer (`ManagedProcess`, `NdjsonParser`, `JsonRpcClient`).
- Implemented official Antigravity (`agy acp`, `headless-stream`, `headless-once`) and OpenCode (`opencode acp`, `opencode run --format json`) adapters.
- Implemented deterministic 19-state orchestration engine, DAG task graph, retry/circuit-breaker policies, and Git worktree isolation.
- Implemented OMP extension (`/orch` commands, `input` hook routing for `external-agent` mode, custom message renderers, and TUI dashboard widgets).
