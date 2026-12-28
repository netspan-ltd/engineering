# Repository guide

Repository map: `packages/*` contains packages, `scripts/` automation, `tests/` tests, and `docs/` documentation; `.planning/` is private/local.

Run `pnpm run verify:foundation` for the gate. Record evidence and obtain independent review at an exact SHA: the reviewer is not the implementer. Status remains NOT RUN until evidenced and independently reviewed.

Commits are authored as `NETSPAN LTD <dev@netspan.io>` unless local git configuration specifies otherwise; no AI attribution, no Co-authored-by for AI, and no session trailer.

Toolchain pins are authoritative; see `.planning/RUNBOOK.md`. See `CONTRIBUTING.md` and `.planning/RUNBOOK.md` for the workflow.
