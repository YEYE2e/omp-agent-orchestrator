# Compatibility Report

**Inspection Date**: 2026-12-01  
**Platform**: Windows 11 (`win32 x64`)

## 1. Verified Tool Versions

| Component | Detected Version | Binary / Package Path |
|---|---|---|
| Oh My Pi (`omp`) | `omp/19.4.0` | `C:\Users\usrTechsoft\.bun\bin\omp.exe` (`@oh-my-pi/pi-coding-agent` 19.4.0) |
| Google Antigravity (`agy`) | `1.5.21` | `C:\Users\usrTechsoft\AppData\Local\agy\bin\agy.exe` |
| OpenCode (`opencode`) | `opencode v2.4.3` | `C:\Users\usrTechsoft\.bun\bin\opencode.exe` |
| Bun | `1.4.3` | `C:\Users\usrTechsoft\.bun\bin\bun.exe` |
| Node.js | `v24.20.0` | `C:\Program Files\nodejs\node.exe` |
| Git | `2.55.0.windows.5` | `C:\Program Files\Git\cmd\git.exe` |

## 2. Verified OMP Extension APIs (`@oh-my-pi/pi-coding-agent` 19.4.0)

Inspected directly in `src/extensibility/extensions/types.ts`, `runner.ts`, `directory-resolution.ts`, and `src/modes/controllers/input-controller.ts`:

- **Extension discovery**: `package.json` `"omp": { "extensions": ["./src/extension/index.ts"] }` is resolved by `resolveExtensionDirectory`.
- **Input interception (`external-agent` mode)**: `input-controller.ts` invokes `extensionRunner.emitInput(text, images, "interactive")` BEFORE `parseSlashCommand` and BEFORE the native LLM loop. Returning `{ handled: true }` short-circuits submission with zero native LLM calls.
- **Handler timeout constraint**: `runner.ts` wraps `input` handlers in `#runHandlerWithTimeout(..., extensionHandlerTimeoutMs)`. Handlers MUST dispatch external agent turns asynchronously and return `{ handled: true }` immediately.
- **Transcript rendering**: `pi.sendMessage(payload, { triggerTurn: false })` renders custom messages immediately without triggering a native LLM turn. `pi.registerMessageRenderer` registers custom renderers.
- **TUI primitives**: `ctx.ui.setStatus`, `ctx.ui.setWidget`, `ctx.ui.setWorkingMessage`, `ctx.ui.notify`, `ctx.ui.approve`, `ctx.ui.confirm`, `ctx.ui.select`.

## 3. Verified Antigravity Interfaces (`agy 1.5.21`)

Live JSON-RPC `initialize` handshake against `agy acp`:
- `protocolVersion`: `1`
- `agentInfo`: `{ name: "Antigravity ACP Server", version: "1.5.21" }`
- `agentCapabilities`: `loadSession: true`, `promptCapabilities: { image: true, audio: false, embeddedContext: true }`, `sessionCapabilities: { resume, close, load, list, additionalDirectories }`, `_meta.antigravity: { tier: true, systemPrompt: { append: true } }`.
- Headless CLI flags verified via `agy --help`: `--input-format stream-json --output-format stream-json`, `-p --output-format stream-json`, `--json-schema`, `--conversation`/`--resume`, `--mode (accept-edits|auto|plan)`, `--sandbox`, `--process-per-session`.
- Model discovery verified via `agy models`.

## 4. Verified OpenCode Interfaces (`opencode v2.4.3`)

Live JSON-RPC `initialize` handshake against `opencode acp`:
- `protocolVersion`: `1`
- `agentInfo`: `{ name: "OpenCode", version: "2.4.3" }`
- `agentCapabilities`: `loadSession: true`, `promptCapabilities: { embeddedContext: true, image: true }`, `sessionCapabilities: { additionalDirectories, close, delete, fork, list, resume }`.
- CLI flags verified via `opencode run --help`: `--session`, `--model`, `--agent`, `--format json`, `--worktree`, `--auto`.
- Model discovery verified via `opencode models`.

## 5. Known Limitations & Decisions

- Implemented a lightweight, typed JSON-RPC 2.0 ACP client directly in `src/transport/jsonrpc.ts` + `src/adapters/acp-shared.ts` instead of adding `@agentclientprotocol/sdk` as a runtime dependency, keeping the extension minimal while remaining wire-compatible with `protocolVersion: 1`.
- OMP interactive startup still initializes its own session state; `external-agent` mode prevents native LLM calls on user prompts via `pi.on("input")` returning `{ handled: true }`, while preserving `/`, `!`, and `$` commands.
