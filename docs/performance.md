# Performance

- **Lightweight Runtime**: Single dependency (`zod`); no background HTTP daemon or SQLite database required for MVP.
- **Incremental Streaming**: Bounded `NdjsonParser` (4 MiB max line) processes stdout chunks without buffering entire transcripts.
- **Benchmarking**: Run `bun run benchmark` to measure zero-inference ACP `initialize` startup latency for `agy acp` and `opencode acp` on your machine.
