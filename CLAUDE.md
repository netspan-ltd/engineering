# Reviewer guide

This is a short repo-level file, not the owner's global instructions.

Repository map: `packages/*` contains packages, `scripts/` automation, `tests/` tests, and `docs/` documentation; `.planning/` is private/local.

Review evidence at an exact SHA: the reviewer is not the implementer. Status remains NOT RUN until evidenced and independently reviewed. The gate is `pnpm run verify:foundation`.

Toolchain pins are authoritative; see `.planning/RUNBOOK.md`. Commits are authored as `NETSPAN LTD <dev@netspan.io>` unless local git configuration specifies otherwise, with no AI attribution, no AI Co-authored-by, and no session trailer. See `CONTRIBUTING.md` and `.planning/RUNBOOK.md` for the workflow.
