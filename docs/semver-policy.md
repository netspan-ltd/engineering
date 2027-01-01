# Shared config SemVer policy

Classify changes by their effect on consumers of the public configuration surface.

| Version change | Consumer impact                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------- |
| Major          | New or stricter diagnostics, removed rules, changed defaults, or removed or renamed exports.      |
| Minor          | New exported subpaths and other opt-in additions that preserve existing defaults and diagnostics. |
| Patch          | Documentation or internal changes that preserve the exported interfaces and effective behaviour.  |

Treat any change to a declared peer-dependency or engine range as `major` pending review. This
includes narrowing, widening, adding or removing a range, since even a widened range can shift
the resolved versions. Use the highest classification when a change has multiple effects. For a
breaking change, ship a migration note naming the affected packages and subpaths, the changed
diagnostics, defaults or requirements, and the steps consumers can take to update their code,
config or toolchain.

[`scripts/api-surface.mjs`](../scripts/api-surface.mjs) records the public package manifest fields.
[`scripts/semver-classify.mjs`](../scripts/semver-classify.mjs) classifies changes to that API
surface and to the recorded compiler, lint and formatter settings. The contract tests report
drift with its classification and require review of the proposed change.

The [v0.1.0 behavioural baseline](../tests/contract/baseline/v0.1.0-baseline.json) references the
effective-config snapshots for ESLint, Prettier and TypeScript and the Astro and Node diagnostics
snapshots. It records the package API surface and the verified tuples. Update a baseline manually
after reviewing the change and its version impact. The gate never updates baselines automatically.

## Exported subpaths

The [packaging ADR](adr/0001-packaging-and-peer-isolation.md) defines the package boundaries.

| Package                    | Exported subpaths                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `@netspan/eslint-config`   | `.` (base, including `restrictImports`), `./typescript`, `./node`, `./browser`, `./testing`, `./astro`, `./package.json` |
| `@netspan/prettier-config` | `.`, `./astro`, `./package.json`                                                                                         |
| `@netspan/tsconfig`        | `.` (alias for `./base.json`), `./base.json`, `./node.json`, `./browser.json`, `./astro.json`, `./package.json`          |

E04 added `@netspan/eslint-config/astro`, `@netspan/prettier-config/astro` and
`@netspan/tsconfig/astro.json` as opt-in interfaces. Adding an opt-in export is a minor
change. Adding, tightening or removing an Astro diagnostic, or changing an Astro overlay
default, is a major change. All three packages are private and unpublished. See the
[Astro consumer example](astro.md) for the composition.

## Verified compatibility

The development tests verified this tuple. The [Astro consumer example](astro.md) documents the
`sharp`-free profile and the `svgo@4.1.0>css-select` security override.

| OS    | Node    | TypeScript | ESLint  | Prettier | Package manager |
| ----- | ------- | ---------- | ------- | -------- | --------------- |
| Linux | 26.15.1 | 6.0.3      | 10.17.0 | 3.10.3   | pnpm 12.31.0    |

Prettier 3.10.3 is the tested version. The declared peer range is `~3.10.3`. The ESLint config
declares `eslint@^10.17.0` and TypeScript `>=5.9.3 <6.1.0`. These ranges describe declared
installation constraints.

Under the owner's 2027-01-01 decision, the three Astro profiles retain the declared peer range
`astro: ^7`. E04 verified Astro 7.5.4 on Node 26.15.1, with Tailwind 4.3.5 as an opt-in variant.
E05 records Astro 7.5.4 as the only verified Astro version. Astro 7.5.5 and later 7.x releases
remain unclaimed until separately and independently verified through an owner-approved matrix
expansion. The broader [compatibility matrix](COMPATIBILITY.md) lists the tuples verified by the E05
hosted run.

## Private artifact provenance

Hosted CI runs the consumer closure and fixture tests through `verify:foundation`. The
private provenance command is a separate acceptance and release gate. Hosted CI never invokes
it with acceptance evidence.

Before provenance-dependent installation or promotion, establish a private, independently
reviewed record for the exact candidate and its retained tarballs. Keep the record immutable,
outside all packaging inputs, under `.planning/evidence/consumer-provenance.json` by default.
Set `NETSPAN_PROVENANCE_EVIDENCE` to select another controlled record. Keep the tarballs in their
own directory and pass that directory to the verifier.

```sh
pnpm run verify:provenance --artifacts /path/to/retained-tarballs
```

The record is a JSON object with these fields.

- `schemaVersion` is the number `1`.
- `inputs` maps repository-relative paths to lowercase SHA-256 hex digests of their bytes.
  Include `.npmrc`, `.nvmrc`, `LICENSE`, `package.json`, `pnpm-lock.yaml`,
  `pnpm-workspace.yaml`, `toolchain.lock.json`, and each of the three package manifests and
  the source files in its `files` allowlist.
- `toolchain` records `node` as the value of `process.version` (with the `v` prefix),
  `platform` and `arch` as Node's platform and architecture, and `pnpmSha256` as the lowercase
  SHA-256 hex digest of the approved native pnpm executable that packed the artifacts.
- `artifacts` maps each of the three full package names to an object containing `filename`
  (the basename produced by `pnpm pack`) and `sha256` (the lowercase SHA-256 hex digest of
  the retained tarball bytes).

The verifier checks the input and toolchain hashes, package identity, and the raw bytes of each
retained tarball against the recorded digest. It also hashes the archived license and every
allowlisted source member and compares those hashes to the corresponding recorded inputs.
The packed manifest is checked for identity and packaging declarations because pnpm rewrites
it during packing. The verifier exits nonzero on missing, stale, malformed, substituted or
mismatched evidence and prints the evidence path on success. Install or promote the same
retained tarballs that were verified. Changes to packaging inputs or the toolchain require a
newly reviewed record.
