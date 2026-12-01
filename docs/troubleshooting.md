# Troubleshooting

1. **Run diagnostics first**: `bun run doctor` or `/orch doctor` inside OMP.
2. **`NOT_INSTALLED`**: Ensure `agy`, `opencode`, `omp`, `bun`, and `git` are on `PATH`.
3. **`AUTH_REQUIRED`**: Run `agy` or `opencode auth login` directly in your terminal; the extension never stores or extracts tokens.
4. **`external-agent` mode not intercepting**: Verify `/orch mode external-agent` was set, and ensure you are not prefixing prompts with `/`, `!`, or `$` (which intentionally pass through to OMP).
5. **Corrupt state file**: `AtomicStateStore` automatically backs up corrupt state to `*.corrupt-<timestamp>.bak` and resets cleanly.
