# Architecture

## Overview

`omp-agent-orchestrator` separates **deterministic orchestration** (`src/orchestration/`, `src/sessions/`, `src/workspace/`, `src/security/`) from **OMP UI integration** (`src/extension/`, `src/ui/`) and **external agent transports** (`src/adapters/`, `src/transport/`).

```mermaid
flowchart LR
    User[User in OMP TUI] --> Router[OMP Extension & Input Router]
    Router --> Engine[Deterministic Orchestration Engine]
    Engine --> Coord[Antigravity Adapter: Coordinator]
    Engine --> Impl[OpenCode Adapter: Implementer]
    Engine --> Rev[Antigravity Adapter: Reviewer]
    Engine --> Git[Git & Worktree Isolation]
    Coord -->|agy acp| Agy1[Official agy process 1]
    Impl -->|opencode acp| OC[Official opencode process]
    Rev -->|agy acp --process-per-session| Agy2[Official agy process 2]
```

## Sequence: Plan -> Implement -> Verify -> Independent Review

```mermaid
sequenceDiagram
    participant U as User (OMP)
    participant E as OrchestrationEngine
    participant C as Antigravity Coordinator
    participant I as OpenCode Implementer
    participant R as Antigravity Reviewer (Isolated)

    U->>E: /orch start <request>
    E->>C: Create Plan (JSON schema)
    C-->>E: ExecutionPlan
    E->>U: WAITING_PLAN_APPROVAL
    U->>E: /orch approve
    E->>I: Dispatch Task in Git Worktree
    I-->>E: ImplementationResult
    E->>E: Run validated verification commands
    E->>R: Review real git diff + evidence (fresh session)
    R-->>E: ReviewResult (APPROVED / CHANGES_REQUIRED)
    E->>U: WAITING_FINAL_APPROVAL
```
