# Shared config SemVer policy

Classify changes by their effect on consumers of the public configuration surface.

| Version change | Consumer impact                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------ |
| Major          | New or stricter diagnostics, removed rules, changed defaults, and removed or renamed exports.    |
| Minor          | Additive, opt-in surface that leaves existing consumers' defaults and diagnostics intact.        |
| Patch          | Documentation or internal changes that preserve the exported interfaces and effective behaviour. |

Use the highest classification when a change has multiple effects. Review tightened peer
ranges and other install-time changes for compatibility impact as well. For a breaking change,
ship a migration note naming the affected packages and subpaths, the changed diagnostics or
defaults, and the steps consumers can take to update their code, config or toolchain.

The [effective-config classifier](../scripts/semver-classify.mjs) compares the recorded compiler,
lint and formatter settings. The contract test reports drift with the classification and
requires review of the proposed change. Review exported interfaces, peer ranges and effects
outside the config snapshots alongside that diff. Update a baseline manually after reviewing
the change and its version impact. The gate never updates baselines automatically.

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

## Tested tuple

E03 uses one development tuple for its tests. The Astro profile's documented consumer workspace (the `sharp`-free profile and the `svgo@4.1.0>css-select` security override) is specified in [astro.md](astro.md).

| OS    | Node    | TypeScript | ESLint  | Prettier | Package manager |
| ----- | ------- | ---------- | ------- | -------- | --------------- |
| Linux | 26.15.1 | 6.0.3      | 10.17.0 | 3.10.3   | pnpm 12.31.0    |

Prettier 3.10.3 is the tested version. The declared peer range is `~3.10.3`. The ESLint config
declares `eslint@^10.17.0` and TypeScript `>=5.9.3 <6.1.0`. These ranges describe declared
installation constraints.

E04 exercised Astro 7.5.4, Tailwind 4.3.5 as an opt-in variant, and Node 26.15.1 in the
Astro fixture. The full compatibility and external-tarball matrix is deferred to E05,
including npm and pnpm, macOS and Windows, Node 24 and 22, and multiple Astro minors.
See [compatibility targets](COMPATIBILITY.md).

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
