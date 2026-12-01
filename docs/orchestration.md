# Orchestration

## Profiles

- **FAST**: Brief plan, single implementer in current workspace, targeted verification, optional review.
- **DELEGATED**: Full plan, isolated Git worktree, OpenCode implementation, local verification, independent Antigravity review, up to `maxReviewRounds` fix iterations.
- **ORCHESTRATED**: Multi-task DAG scheduling with dependency resolution, isolated worktrees, controlled concurrency, and independent review.

## State Machine

States: `IDLE`, `ANALYZING`, `PLANNING`, `WAITING_PLAN_APPROVAL`, `READY`, `DISPATCHING`, `IMPLEMENTING`, `VERIFYING`, `REVIEWING`, `WAITING_PERMISSION`, `CHANGES_REQUESTED`, `REPLANNING`, `WAITING_FINAL_APPROVAL`, `COMPLETED`, `PAUSED`, `BLOCKED`, `FAILED`, `CANCELLED`, `RECOVERING`.
