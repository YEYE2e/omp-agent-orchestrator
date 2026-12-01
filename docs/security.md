# Security

- **No `shell: true`**: All external processes (`agy`, `opencode`, `git`, verification commands) are spawned via `node:child_process.spawn(exec, args, { shell: false })`.
- **Path & Symlink Containment**: `isPathInsideWorkspace` resolves canonical paths via `fs.realpathSync` to block `..` traversal and symlink escapes.
- **Protected Paths**: `.env`, `.git`, private keys, and credential files are blocked from writes and gated for reads.
- **Secret Redaction**: `EventBus` and `OrchestratorLogger` redact API keys, bearer tokens, and sensitive object keys before storing events.
- **Permission Broker**: Interactive agent `session/request_permission` requests are bridged to OMP `ctx.ui.approve` / `select` and are NEVER auto-approved.
