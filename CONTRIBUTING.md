# Contributing

GSD Relay 1.0.0 uses GSD core VERSION 1.21.0. Its supported commands are `gsd-relay --help` and `gsd-relay --selftest`; help prints `Usage: gsd-relay [--help | --selftest]`. Discuss and plan run on Claude, execute runs on Codex, and verify runs on Claude. Phase 1 executes on Codex (GPT), so Claude is the independent reviewer lane: the reviewer is not the implementer. Self-approval is not permitted.

## Evidence contract

Record each acceptance result with all nine columns:

| requirement ID | phase/wave | expected | command/scenario | result/exit | SHA+dep tuple | evidence path/digest | reviewer/time | PASS/FAIL/BLOCKED/NOT RUN |
| -------------- | ---------- | -------- | ---------------- | ----------- | ------------- | -------------------- | ------------- | ------------------------- |

A review is void if HEAD moves: the reviewer pins the exact SHA and reruns the commands for the new HEAD. A material change to a reviewed file voids its prior review evidence; capture new evidence and obtain a new independent review. Use NOT RUN until a result is evidenced and independently reviewed.

## wave test plan

Run a quick `vitest run` for each task. For each wave and the phase gate, run `pnpm run verify:foundation` and `node scripts/check-toolchain.mjs`. The foundation gate is `verify:toolchain && typecheck && test && check:security`. The slow `verify:repro` runs only in the weekly scheduled workflow (`scheduled.yml`), authored and SHA-pinned this phase (01-05). CI stays NOT RUN when there is no push this phase.

## Independent stage approval

The mandatory `/cr` stage-approval gate applies to every accepted implementation commit. An independent reviewer, distinct from the author and implementer, must review first. Fix genuine findings and rerun checks, with at most three review cycles before escalating unresolved findings to the owner. Commits are provisional until review passes; no commit is accepted or pushed until that PASS. Tests are never weakened to pass; required tests are never focused (`.only`) or silently skipped.

Use existing subscriptions and quotas only; do not add paid model, API, CI, or review services.

## handoff

The acceptance handoff is the phase evidence bundle under `.planning/phases/.../evidence/` together with Claude independent-review sign-off at an exact SHA. The consumer registry-install handoff receipt is E06.

Private execution records (runbook, evidence) live under `.planning/` and are not published.
