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

| Package                    | Exists in E03                                                                                   | Planned for E04 |
| -------------------------- | ----------------------------------------------------------------------------------------------- | --------------- |
| `@netspan/eslint-config`   | `.` (base), `./typescript`, `./node`, `./browser`, `./testing`, `./package.json`                | `./astro`       |
| `@netspan/prettier-config` | `.`, `./package.json`                                                                           | `./astro`       |
| `@netspan/tsconfig`        | `.` (alias for `./base.json`), `./base.json`, `./node.json`, `./browser.json`, `./package.json` | `./astro.json`  |

The Astro subpaths are outside E03. See the [consumer SemVer policy](../semver-policy.md)
for the exported interface and change classification.
Each package remains `private: true` until E05/E06. Only explicitly declared release packages
are ever published.

Behaviour-defining plugins belong in `dependencies`, pinned exactly. Consumer toolchains such as
eslint, typescript and prettier belong in bounded `peerDependencies`. Framework-only dependencies,
including astro packages and jsx-a11y, belong in optional `peerDependencies`, with
`peerDependenciesMeta` marking each as `optional: true`.

| Package                    | E03 dependencies                                                                         | E03 peers                                      |
| -------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `@netspan/eslint-config`   | `eslint-plugin-simple-import-sort@14.0.0`, `globals@17.15.1`, `typescript-eslint@8.77.0` | ESLint `^10.17.0`, TypeScript `>=5.9.3 <6.1.0` |
| `@netspan/prettier-config` | None                                                                                     | Prettier `~3.10.3`                             |
| `@netspan/tsconfig`        | None                                                                                     | None                                           |

Node-profile consumers provide their own `@types/node`. The E03 manifests declare no
framework or optional dependencies. The root workspace links serve self-hosting and are absent
from packed manifests.

For R04, a framework subpath may import only its own optional framework peers. The main `.`
exports must load without those peers installed. Astro peer loading is reserved for the
planned Astro subpaths. The dependency-graph test checks the direct install-time declarations
for denylisted frameworks, including Angular, NestJS and RxJS. The E03 outside-workspace
consumer test checks the packed E03 packages and their resolved dependency closure against the
tracked lockfile.

The full external-tarball consumer matrix is deferred to E05: install each tarball in a clean
consumer, with and without each optional peer, across the Node tiers.

## Status

Accepted for E02 packaging and isolation. The export and dependency tables reflect the E03
manifests. The packages are unpublished.

## Consequences

The current manifests and packed files can be checked before any release. Future subpaths must
preserve isolation and be added to the export map and tarball allowlist when implemented.

eslint-plugin-jsx-a11y 6.10.2 excludes ESLint 10; E04 plans eslint-plugin-jsx-a11y-x 0.2.1.
ESLint 10 reads eslint.config.* per linted-file directory. The declared floors typescript
`>=5.9.3 <6.1.0`, eslint `^10.17.0`, and prettier `~3.10.3` are claims to test in E03/E05,
not statements of support.
