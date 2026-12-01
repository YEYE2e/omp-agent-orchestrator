# Configuration

Configuration is merged in order:
1. Built-in defaults (`src/config/defaults.ts`)
2. Global config (`~/.omp/agent/omp-agent-orchestrator.json`)
3. Project config (`.omp/orchestrator.json`) — **sanitized** so untrusted repos cannot elevate `security.permissionMode`, `security.allowDangerousOperations`, `workspace.autoMerge`, `workspace.autoPush`, or `*.binaryPath`.

See `examples/orchestrator.config.json` for a complete reference. Setting `model: null` uses the native default model configured inside `agy` or `opencode`.
