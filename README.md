# Netspan engineering configs

This workspace contains shared ESLint, TypeScript and Prettier configurations.

## Registry installation after public release

The packages remain private and unpublished. Registry installation becomes available only after
the authorised first public release. These are the planned install commands for ESLint alone and
for all three configurations.

```sh
npm install -D @netspan/eslint-config
npm install -D @netspan/eslint-config @netspan/tsconfig @netspan/prettier-config
pnpm add -D @netspan/eslint-config @netspan/tsconfig @netspan/prettier-config
```

Consumers must satisfy the applicable peer dependencies of the configurations they use. Engineering
uses pnpm for development. The [E05 compatibility matrix](docs/COMPATIBILITY.md) verified consumer
compatibility with npm and pnpm on the listed tuples.

## Pre-release tarball verification

The current [external consumer verification](tests/consumer/outside-workspace.test.mjs) packs the
actual distributable artifacts, installs them outside the workspace and runs the configuration
example below before publication.

## Candidate verification

`pnpm run verify:foundation` is the repository gate and includes the full `check:security` command.
`check:security:local` checks the installed dependency licences and scans tracked files for secrets.
`check:security:audit` runs the registry advisory audit and requires registry access. The full
security command requires both operations to pass. High or critical advisories and unavailable or
invalid audit results fail the audit gate.

`npm run verify:local` runs the offline-capable checks for a single candidate. It runs
`verify:toolchain`, `typecheck`, `lint`, `format:check`, `test`, `test:coverage`,
`verify:install-policy` and `check:security:local`. A successful offline run leaves
`check:security:audit` as a separate required gate. Record that result for the same candidate in a
network-enabled verification environment. Candidate acceptance remains subject to the repository
gate, independent review and any applicable private provenance checks.

### Offline prerequisites

On a trusted provisioning host with registry access, bootstrap the pinned toolchain and install
the candidate's workspace dependencies from its frozen lock. Run these commands from that same
candidate with separate provisioning destinations outside the worktree. The consumer destination
must be new.

```sh
node scripts/provision-pnpm.mjs --install-policy-store "$install_policy_store"
node scripts/provision-pnpm.mjs --consumer-provision-dir "$consumer_provision_dir"
```

Use a sandbox with networking disabled, a read-only Git checkout with its frozen dependencies
installed, and the provisioned Node/npm and native pnpm. Make the checkout's Git metadata available
for tracked-file checks. Mount both provisioned inputs read-only. Give the run a fresh,
credential-free writable `HOME` outside the system temporary directory and a writable `TMPDIR`.
Pass the provisioned paths as `NETSPAN_TOOLCHAIN_DIR`, `NETSPAN_INSTALL_POLICY_STORE` and
`NETSPAN_CONSUMER_PROVISION_DIR`.

The consumer provisioner records hashes for the pnpm store and registry metadata used by the
approved outside-workspace install. Include its `manifest.json` in the trusted provisioning
evidence. Record the digest emitted by `provision-pnpm.mjs --consumer-provision-dir` on the trusted
provisioning host and supply it to the sandbox as `NETSPAN_CONSUMER_PROVISION_MANIFEST_SHA256`.
Offline consumer verification fails closed unless that value is a lowercase 64-character
hexadecimal SHA-256 that matches the manifest. Verification checks the recorded inputs as it
copies them to scratch. For the non-Astro (Node) consumer it uses the candidate's approved lock
to validate the resolved consumer closure before the offline frozen install, and replays the
host's recorded `minimumReleaseAge` and `trustPolicy` verdict via `cache/lockfile-verified.jsonl`.
That verdict is computed on the provisioning host with registry access. The documented Astro consumer
instead resolves from its own documented `pnpm-workspace.yaml` policy, without the approved-lock
validation; pnpm's default `minimumReleaseAge` still applies to its lock and no `trustPolicy` is
configured. Its installed closure is licence-checked during offline verification, but its registry
advisory audit runs online only and is skipped offline. Registry audit and applicable provenance
checks remain the authoritative verification gates for advisory and provenance results.

The consumer test then runs ESLint, Prettier and TypeScript against the example below.
`verify:local` writes coverage reports to a fresh directory under `TMPDIR` and prints its path.
For a standalone `test:coverage` run, `NETSPAN_COVERAGE_DIR` overrides the default `coverage/`
destination. When setting it manually, use a dedicated, empty directory because Vitest clears the
reports directory before writing.

For Astro projects, see the [Astro consumer example](docs/astro.md). The E04 fixture exercised
Astro 7.5.4 on Node 26.15.1 with Tailwind 4.3.5 as an opt-in variant.

## Node consumer example

The four files below show how a Node consumer configures and uses the packages. To run the example
with local tarballs today, create the files in an empty consumer directory and substitute the paths
to your three packed artifacts in the pnpm commands below.

```sh
pnpm add -D /path/to/netspan-eslint-config-0.0.0.tgz /path/to/netspan-tsconfig-0.0.0.tgz /path/to/netspan-prettier-config-0.0.0.tgz
pnpm add -D 'eslint@^10.17.0' 'typescript@>=5.9.3 <6.1.0' 'prettier@~3.10.3' 'eslint-config-prettier@^10.2.0' @types/node
pnpm exec eslint src/legacy.ts
pnpm exec prettier --check src/legacy.ts
pnpm exec tsc -p tsconfig.json --noEmit
```

Consumers supply their own `@types/node` and should select the major that matches their Node
runtime. TypeScript gets the Node ambient types through the `node.json` profile.

### `package.json`

```json
{
  "name": "netspan-config-consumer",
  "private": true,
  "type": "module",
  "prettier": "@netspan/prettier-config"
}
```

### `eslint.config.mjs`

```js
import node from '@netspan/eslint-config/node';
import typescript from '@netspan/eslint-config/typescript';
import eslintConfigPrettier from 'eslint-config-prettier/flat';

export default [
  ...typescript,
  ...node,
  {
    files: ['src/legacy.ts'],
    rules: {
      // This legacy boundary receives both null and undefined. Keep strict equality elsewhere.
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  eslintConfigPrettier,
];
```

### `tsconfig.json`

```json
{
  "extends": "@netspan/tsconfig/node.json",
  "include": ["src/**/*.ts"]
}
```

### `src/legacy.ts`

```ts
export function platformOr(value: string | null | undefined): string {
  return value == null ? process.platform : value;
}
```

The TypeScript ESLint profile includes the JavaScript base and uses the nearest TypeScript
project for typed linting. Add the Node overlay for Node globals or the browser overlay for
browser globals, scoped to the files that run in that environment. Keep those ESLint scopes
aligned with the TypeScript compiler profiles. The overlays set static globals and types.
Runtime and module boundaries still need project policy and integration tests.

ESLint reports code and policy issues. Prettier owns formatting, with `eslint-config-prettier`
last in the flat config to disable conflicting rules. Prettier's `printWidth: 100` guides wrapping
and some lines can exceed it. If you use the testing overlay with Vitest globals, explicitly
import `aroundEach` and `aroundAll` from `vitest` when needed.

E03 exercises Node 26.15.1, TypeScript 6.0.3, ESLint 10.17.0 and Prettier 3.10.3 on Linux with
pnpm. Prettier 3.10.3 is the tested version within the declared `~3.10.3` peer range. The E05
compatibility matrix validated Node 24 and 22 with npm and pnpm on the listed Ubuntu, macOS and
Windows tuples. See the
[consumer guide](docs/consumer-guide.md), [standards enforcement map](docs/standards-enforcement-map.md),
[ESLint enforcement boundaries](docs/enforcement-boundaries.md) and [SemVer policy](docs/semver-policy.md).
