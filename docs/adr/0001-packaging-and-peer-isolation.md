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

The current package manifests export these subpaths.

| Package                    | E03 subpaths                                                                                    | E04 subpaths   |
| -------------------------- | ----------------------------------------------------------------------------------------------- | -------------- |
| `@netspan/eslint-config`   | `.` (base), `./typescript`, `./node`, `./browser`, `./testing`, `./package.json`                | `./astro`      |
| `@netspan/prettier-config` | `.`, `./package.json`                                                                           | `./astro`      |
| `@netspan/tsconfig`        | `.` (alias for `./base.json`), `./base.json`, `./node.json`, `./browser.json`, `./package.json` | `./astro.json` |

The [consumer SemVer policy](../semver-policy.md) classifies additive, opt-in subpaths as minor.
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

E04 adds these optional peers, each marked with `peerDependenciesMeta.optional: true`.

- `@netspan/eslint-config` declares `astro` (`^7`), `eslint-plugin-astro` (`~3.2.3`),
  `astro-eslint-parser` (`~3.2.0`), and `eslint-plugin-jsx-a11y-x` (`~0.2.1`).
- `@netspan/prettier-config` declares `prettier-plugin-astro` (`~1.1.2`).
- `@netspan/tsconfig` remains dependency-free. Its `./astro.json` subpath is a compiler options overlay.

The four Astro plugins are exact-pinned root development dependencies for self-hosting.
Astro itself is supplied by consumers and the Astro fixture. Tailwind class ordering is
opt-in through consumer composition with `prettier-plugin-tailwindcss`. It does not apply
inside `.astro` files at the tested versions (`prettier@3.10.3`, `prettier-plugin-astro@1.1.2`,
`prettier-plugin-tailwindcss@0.8.1`): their classes keep the written order, without an error.
Sorting is tested on HTML only. Native `.astro` sorting is deferred until an upstream release
supports it.
Node-profile consumers provide their own `@types/node`. The root workspace links serve
self-hosting and are absent from packed manifests.

For R04, a framework subpath may import only its own optional framework peers. The main `.`
exports must load without those peers installed. Astro peer loading is reserved for the
ESLint and Prettier `./astro` subpaths. The dependency-graph test checks dependency declarations
for denylisted frameworks, including Angular, NestJS, RxJS and Nx. The base outside-workspace
consumer test checks the packed packages and their resolved dependency closure against the
tracked lockfile with only the required peers supplied.

The full external-tarball consumer matrix is deferred to E05: install each tarball in a clean
consumer, with and without each optional peer, across the Node tiers.

## Status

Accepted for E02 packaging and isolation. The package contracts include the E04 Astro subpaths.
The packages are unpublished.

## Consequences

The current manifests and packed files can be checked before any release. Future subpaths must
preserve isolation and be added to the export map and tarball allowlist when implemented.

The Astro ESLint subpath uses `eslint-plugin-jsx-a11y-x` for ESLint 10-compatible accessibility rules.
ESLint 10 reads eslint.config.* per linted-file directory. The declared floors typescript
`>=5.9.3 <6.1.0`, eslint `^10.17.0`, and prettier `~3.10.3` are claims to test in E03/E05,
not statements of support.
