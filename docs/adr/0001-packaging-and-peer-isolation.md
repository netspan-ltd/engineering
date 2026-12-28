# ADR-0001: Packaging and peer isolation

- Status: Accepted for E02
- Date: 2026-12-28
- Requirements: ENG-04, R04
- Deciders: project owner, planning and review, implementation

## Context

The workspace contains composable configuration packages for ESLint, Prettier and TypeScript.
Their package boundaries must be explicit before release, and consumers must be able to use the
main configuration without installing a framework they do not use. The workspace root is private.

## Decision

Packages use ESM and expose composable configurations through an `exports` subpath map.
Each map explicitly exports `./package.json`; `exports` encapsulates everything not listed.
A `files` allowlist controls the published tarball, including the files targeted by exports.

The current map contains only entries that exist today:

- All three packages export `.` and `./package.json`.
- `@netspan/tsconfig` additionally exports `./base.json`.

Planned subpath map (recorded now; only the entries in the "Exists today" column are created in
E02 — the rest are planned and added when their files are implemented in E03/E04):

| Package | Planned subpaths | Exists today |
|---------|------------------|--------------|
| @netspan/eslint-config | `.` (= base), `./typescript`, `./node`, `./browser`, `./testing`, `./astro` | `.`, `./package.json` |
| @netspan/prettier-config | `.`, `./astro` | `.`, `./package.json` |
| @netspan/tsconfig | `.` (= `base.json`), `./base.json`, `./node.json`, `./browser.json`, `./astro.json` | `.`, `./base.json`, `./package.json` |

Future subpaths such as `./astro` (and the others in the table) are planned, not yet created.
Each package remains `private: true` until E05/E06. Only explicitly declared release packages
are ever published.

Behaviour-defining plugins belong in `dependencies`, pinned exactly. Consumer toolchains such as
eslint, typescript and prettier belong in bounded `peerDependencies`. Framework-only dependencies,
including astro packages and jsx-a11y, belong in optional `peerDependencies`, with
`peerDependenciesMeta` marking each as `optional: true`.

For R04, a subpath imports its framework modules only from its own file. Importing a package's
main `.` export therefore never loads Astro or another optional framework peer. The positive
consumer acceptance case is that importing `.` succeeds without astro installed. The negative
boundary is that only the `./astro` subpath may require astro. Angular, NestJS and RxJS support
is out of scope for E02. The Astro profile pulls in no Angular, NestJS, RxJS or other-framework
dependency: a profile's subpath may require only its own framework peer, and the dependency-graph test enforces that no denylisted framework appears in any package's declared install-time dependencies (its `dependencies`, `peerDependencies` and `optionalDependencies`, direct only — the resolved transitive closure is added once populated in E03).

The full external-tarball consumer matrix is deferred to E05: install each tarball in a clean
consumer, with and without each optional peer, across the Node tiers.

## Status

Accepted for E02: design and executable isolation invariants only; nothing is published.

## Consequences

The current manifests and packed files can be checked before any release. Future subpaths must
preserve isolation and be added to the export map and tarball allowlist when implemented.

eslint-plugin-jsx-a11y 6.10.2 excludes ESLint 10; E04 plans eslint-plugin-jsx-a11y-x 0.2.1.
ESLint 10 reads eslint.config.* per linted-file directory. The declared floors typescript
`>=5.9.3 <6.1.0`, eslint `^10.17.0`, and prettier `~3.10.3` are claims to test in E03/E05,
not statements of support.
