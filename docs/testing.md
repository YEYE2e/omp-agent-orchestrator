# Testing

## Suites

- **Unit (`bun run test:unit`)**: FSM transitions, config sanitization, Zod schemas, DAG cycle detection, retry/circuit-breaker, concurrency limits, secret redaction, path traversal, NDJSON/JSON-RPC parsing, atomic persistence.
- **Integration (`bun run test:integration`)**: Real child-process stdio against `tests/fixtures/mock-acp-agent.ts` and `tests/fixtures/mock-headless-agent.ts`, plus OMP `input-router` verification.
- **Contract (`bun run test:contract`)**: Zero-inference, read-only ACP `initialize` handshake against installed `agy` and `opencode` binaries, plus OMP extension loading check.
- **End-to-End (`bun run test:e2e`)**: Full Plan -> Approve -> Worktree -> Implement (with defect) -> Verify -> Independent Review (`CHANGES_REQUIRED`) -> Fix -> Re-verify -> Re-review (`APPROVED`) -> Final Approval in a temporary Git repo.
