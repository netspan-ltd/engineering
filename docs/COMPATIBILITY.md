# Compatibility

The intended published-package consumer tiers are Node 26 primary, Node 24 supported and Node 22
transitional.

## Runtime versions

- **Development runtime.** The workspace builds and develops on Node 26.15.1, the exact `.nvmrc`
  and workspace `engines.node` pin enforced by `engineStrict`. The package manager pins are npm
  11.21.3 and pnpm 12.31.0.
- **Consumer compatibility range.** The published packages declare `^22.23.4 || ^24.16.0 || ^26.3.0`
  in `engines.node`. This contract admits only the listed majors from their respective floors.
  Future majors are added only after explicit compatibility verification.
- **Tested runtimes.** E03 exercises Node 26.15.1. E05 covers representative Node 24 and Node 22
  versions in the [compatibility matrix](#compatibility-matrix). The pnpm engine-strict install
  checks also validate the three declared floors (22.23.4, 24.16.0 and 26.3.0) through simulated
  engine-contract checks. Each check runs on the development runtime (Node 26.15.1) and uses
  `--config.node-version` to target one floor while installing the dependency-free tsconfig
  package, confirming that pnpm enforces the declared contract.

## Compatibility matrix

| Leg  | Runner       | Node    | Package managers | Example | Repository suite        | TypeScript      |
| ---- | ------------ | ------- | ---------------- | ------- | ----------------------- | --------------- |
| L26  | ubuntu-26.04 | 26.15.1 | pnpm, npm        | both    | yes (verify:foundation) | default (6.0.3) |
| L24  | ubuntu-26.04 | 24.24.0 | pnpm, npm        | both    | no                      | default (6.0.3) |
| L22  | ubuntu-26.04 | 22.24.0 | pnpm, npm        | both    | no                      | default (6.0.3) |
| Lmin | ubuntu-26.04 | 22.23.4 | pnpm, npm        | both    | no                      | 5.9.3 (floor)   |
| M26  | macos-26     | 26.15.1 | pnpm, npm        | node    | no                      | default (6.0.3) |
| M24  | macos-26     | 24.24.0 | pnpm, npm        | node    | no                      | default (6.0.3) |
| M22  | macos-26     | 22.24.0 | pnpm, npm        | node    | no                      | default (6.0.3) |
| W26  | windows-2025 | 26.15.1 | pnpm, npm        | node    | no                      | default (6.0.3) |
| W24  | windows-2025 | 24.24.0 | pnpm, npm        | node    | no                      | default (6.0.3) |
| W22  | windows-2025 | 22.24.0 | pnpm, npm        | node    | no                      | default (6.0.3) |

Repository-suite verification (lint, type-check and all Vitest suites via `verify:foundation`)
runs only on the dev-pin leg L26 because the workspace pins `engines.node` exactly with
`engineStrict` (ADR 0002). Every leg performs published-package consumer verification against the
packed tarballs through `consumer-smoke.mjs`. The npm legs verify installation of the packed
tarballs against a fixed dependency baseline using injected `overrides` and `--before=2026-12-31`.

Astro consumer coverage is claimed only on the Ubuntu legs (L26, L24, L22 and Lmin), which run both
the Node and Astro examples. The macOS and Windows legs run only the Node example.

The full compatibility matrix runs on path-filtered pull requests and on `workflow_dispatch`.
It is also exposed via `workflow_call` so a release workflow can require it as a gate. Release
wiring is deferred to E06, and no release workflow calls the matrix yet.

Each tuple is claimed as verified only after an actual hosted run on that tuple.
The E05 hosted matrix has completed on every listed tuple, verifying each one while leaving the
platforms in the next section unclaimed.

Node 22.23.4 (Lmin) is a superseded floor tuple run with TypeScript 5.9.3 for minimum-boundary
compatibility evidence. The completed E05 hosted run records this tuple as the minimum verified
boundary.

## Unclaimed platforms

The matrix does not cover x64 macOS (the `macos-26` runners are arm64 only), Linux arm64, Linux
musl (e.g. Alpine), or Windows arm64. These platforms carry no support claim.
