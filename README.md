# OMP Agent Orchestrator

An Oh My Pi (OMP) extension that coordinates official external coding agents without replacing their native runtimes, authentication, or tool loops:

- **OMP (`omp/19.4.0`)**: Terminal UI, deterministic workflow controller, approval gates, and session dashboard.
- **Antigravity Coordinator / Planner (`agy 1.5.21`)**: Official Google Antigravity CLI over ACP (`agy acp`) or headless `stream-json`.
- **OpenCode Implementer (`opencode v2.4.3`)**: Official OpenCode over ACP (`opencode acp`) or CLI (`opencode run --format json`).
- **Antigravity Reviewer (`agy 1.5.21`)**: Independent, isolated Antigravity session inspecting real `git diff` and verification evidence.

## Quick Start

```bash
bun install
bun run typecheck
bun run doctor
bun test
```

Load directly in OMP without modifying global files:

```bash
omp --extension ./src/extension/index.ts
```

Or install into `~/.omp/agent/extensions/omp-agent-orchestrator`:

```bash
bun run install:omp
```

## Commands

Run `/orch help` inside OMP for all subcommands (`/orch start`, `/orch plan`, `/orch chat`, `/orch approve`, `/orch status`, `/orch agents`, `/orch tasks`, `/orch cancel`, `/orch mode`, `/orch models`, `/orch doctor`, `/orch config`, `/orch logs`, `/orch history`).

## Documentation

- [Architecture](docs/architecture.md)
- [Compatibility Report](docs/compatibility-report.md)
- [Google Antigravity Policy Compliance](docs/compliance.md)
- [Installation](docs/installation.md)
- [Configuration](docs/configuration.md)
- [Orchestration](docs/orchestration.md)
- [Security](docs/security.md)
- [Testing](docs/testing.md)
- [Performance](docs/performance.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Limitations](docs/limitations.md)
