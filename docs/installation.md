# Installation

## Prerequisites

- Oh My Pi (`omp` >= 19.4.0)
- Google Antigravity CLI (`agy` >= 1.5.21), authenticated via `agy`
- OpenCode (`opencode` >= 2.4.3), authenticated via `opencode auth login`
- Bun (`bun` >= 1.4.0)
- Git (`git` >= 2.x)

## Option 1: Per-session load (no global changes)

```bash
omp --extension "./src/extension/index.ts"
```

## Option 2: Install to OMP extensions directory

```bash
bun install
bun run install:omp --dry-run
bun run install:omp
```

This copies the extension into `~/.omp/agent/extensions/omp-agent-orchestrator` and creates `~/.omp/agent/omp-agent-orchestrator.json` only if it does not exist.

## Uninstall

```bash
bun run uninstall:omp
```
