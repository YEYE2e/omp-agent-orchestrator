# Google Antigravity Policy Compliance

**Verification Date**: 2026-12-01

## Permitted Integration Model

This extension invokes the **unmodified official `agy` binary** (`1.5.21`) via its documented public interfaces:
1. `agy acp` (Agent Client Protocol over stdio JSON-RPC).
2. `agy --input-format stream-json --output-format stream-json` (headless persistent stream).
3. `agy -p --output-format stream-json` (headless single-turn).

All authentication, tool execution, safety checks, and quota accounting remain inside the official Antigravity runtime.

## Explicitly Prohibited Behaviors (Not Implemented)

- No OAuth token extraction or reading of private Antigravity credential files.
- No unofficial authentication flows or private endpoint emulation.
- No OpenAI-compatible inference proxy or `models.yml` provider registration.
- No replacement of Antigravity's internal tool loop with OMP's tool loop.
- No `--dangerously-skip-permissions` by default.
- No multi-account rotation, quota evasion, or origin obfuscation.

## Disclaimer

Google has not certified this extension, and using it does not grant any immunity or guarantee against account rate limits or policy enforcement. Users are responsible for complying with Google Antigravity's current Terms of Service.
