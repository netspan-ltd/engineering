# ADR-0002: Toolchain provisioning and integrity verification

- Status: Accepted; Task 1 rescoped to a named-operation runner; Tasks 3A/3B/4 accepted
- Date: 2026-12-28
- Requirements: ENG-03, ENG-17
- Deciders: project owner, planning and review, implementation

## Context and decision

The toolchain pins Node 26.15.1, npm 11.21.3 and pnpm 12.31.0. Corepack's JavaScript wrapper
and stored manifest hash did not establish the integrity of all executable bytes. The earlier
pass-through launcher also exposed a pnpm CLI too broad to enforce the intended policy reliably.

Provision the official platform-specific `@pnpm/exe` native binary directly. The committed
`toolchain.lock.json` pins the tarball SHA-512 and extracted binary SHA-256. The provisioner checks
the tarball before extraction and the binary before installing it, rechecks cached binaries before
reuse, and rejects unsupported platforms. The verifier checks Node and npm, the exact
`packageManager` identity including its SHA-512 suffix,
and the binary digest before executing the binary by absolute path. Its isolated `--version` probe
is a sanity check, not the integrity authority: pnpm can echo the project pin. Exported resolvers
remain available for the 01-08 reproducibility proof. The `--print-binary` resolver utility supplies
the binary path for 01-08 and is outside the runner's verify path. Only linux-x64 is pinned today.

The canonical entry point is `node scripts/toolchain.mjs <operation>`. It accepts exactly one of
`provision`, `verify`, `install` and `install:frozen`, constructs its own child arguments, and forwards no caller-supplied pnpm
flags, commands or configuration. Provision calls the provisioner and verifier; verify runs the
verifier and integrity suite directly through Node. npm scripts are convenience aliases that run under
the pinned npm; the `packageManager` field remains the identity pin. The runner
preserves HOME and forwards SIGINT, SIGTERM, SIGHUP and SIGQUIT to each child's process group,
including grandchildren, reporting failure on cancellation. SIGKILL cannot be forwarded. The pnpm `--version` probe is a liveness and version sanity check
run in a private temporary working directory with a fixed-allowlist environment. It can discover
ancestor project configuration and fails closed with `ERR_PNPM_BAD_PM_VERSION` for a foreign
ancestor `packageManager`. The controlled install operations enforce lifecycle and hook suppression as described below. Bootstrap requires the Node version
in `.nvmrc` and npm 11.21.3. The full `verify` integrity suite requires a git working tree for its
clone-based fresh-checkout test; `provision` and core check-toolchain verification do not.

Forced cancellation can prevent cleanup of a self-contained `~/.cache/pnpm-provision-*`,
`~/.cache/toolchain-check-*`, `~/.cache/toolchain-integrity-*`, or `~/.cache/toolchain-install-*` temporary directory. A subsequent
run creates fresh temporary work and re-provisions or reuses the verified binary as needed; leftover
temporary directories are safe to delete. Verified cached binaries live in the toolchain directory,
not in these temporary directories.

Cycle-5 C1/C2/C3 are **eliminated by the closed interface**, not waived: the runner exposes neither
CLI overrides nor `with` or `self-update`. It is not an OS sandbox and does not police a developer
running the raw binary outside this workflow. Trusted components include the repository scripts and
pins, Node, npm, tar, the host and operating system. Download and cache substitution remain in scope:
the committed digests are checked before execution. Ambient `(npm|pnpm)_config_*` variables are not
inherited by the pnpm probe, and its config homes are isolated; HOME is not redirected for the runner
or its ordinary children.

## pnpm 12.31.0 configuration precedence

The observed precedence for pnpm-native settings, from highest to lowest, is CLI
`--config.<key>`, environment variables, the project's `pnpm-workspace.yaml`, and the global
`config.yaml`. pnpm recognizes only the lowercase `pnpm_config_` and uppercase `PNPM_CONFIG_`
prefixes for native settings. It selects the global config home from `PNPM_CONFIG_HOME`, then
`XDG_CONFIG_HOME/pnpm`, then `HOME/.config/pnpm`. User `~/.npmrc` can also supply settings such
as the registry. `XDG_DATA_HOME` controls the store location.

First-class flags such as `--dangerously-allow-all-builds` and the `with` and `self-update`
subcommands exist and can override policy or select another pnpm version. The `--config` and
`--userconfig` dotenv loaders do not inject configuration in 12.31.0. The runner avoids this CLI
surface entirely; the controlled probe executes only `--version` in its fixed-allowlist environment and
working directory.

## Controlled installation

The runner checks the toolchain before `install` or `install:frozen`. Both invoke the freshly
SHA-256-verified pnpm binary by absolute path with fixed arguments `install --ignore-scripts
--ignore-pnpmfile`; the frozen operation also adds `--frozen-lockfile`. The flags suppress root and
dependency lifecycle scripts and pnpmfile hooks. With pnpm 12.31.0, `--ignore-scripts` also clears
the otherwise fatal `ERR_PNPM_IGNORED_BUILDS` and overrides `dangerously-allow-all-builds=true`.

The install child receives a temporary no-auth user npmrc containing only the public registry
and an empty global npmrc in the same private directory. The runner strips ambient npm and pnpm
configuration variables except `PNPM_CONFIG_HOME`. It points `NPM_CONFIG_GLOBALCONFIG` and
`pnpm_config_globalconfig` at the empty file and sets `manage-package-manager-versions=false`
and `pm-on-fail=error`.
Ordinary installs retain HOME and the data and configuration homes. Absolute-path invocation
avoids corepack and implicit package-manager switching. `install` can create or update a lockfile.
`install:frozen` requires a matching existing lockfile.

### Offline install-policy fixtures

On the trusted provisioning host, after native bootstrap and installation of Engineering's pinned
dependencies, run:

```sh
node scripts/provision-pnpm.mjs --install-policy-store /absolute/approved-store
```

This command packs the exact public registry artifact `pnpm-12.31.0.tgz` with scripts disabled and
isolated npm configuration. It checks the complete SHA-512 against the package-manager dependency
document in `pnpm-lock.yaml` and checks the tarball manifest before atomically publishing
`/absolute/approved-store/netspan-install-policy/pnpm-12.31.0.tgz` with mode `0444`.

Set `NETSPAN_INSTALL_POLICY_STORE` to that store when invoking `verify:install-policy`. An offline
`verify:local` run uses read-only provisioned inputs, a read-only candidate, fresh credential-free
HOME, explicit writable scratch and disabled networking. Include the wrapper subtree and the
consumer provisioning manifest in the approved input inventory. See the
[offline prerequisites](../../README.md#offline-prerequisites).

The verifier rechecks the archive against the tracked lock before preparing any fixtures. Each fixture
imports authenticated bytes into a private pnpm store under its own HOME. The pinned native binary
resolves the package-manager graph offline from version-specific scratch metadata built from the
verified manifest, the locked resolutions and the recorded publication times. Install outputs and
cache writes go to the fixture workspace and private HOME. The suite checks the generated
package-manager lock against the approved graph and runs the missing-lock and frozen-lock controls
through the normal Engineering runner. The host supplies network isolation during candidate
verification.

Offline verification of the non-Astro (Node) consumer replays the provisioning host's recorded
`minimumReleaseAge` and `trustPolicy` verdict from the provisioned `cache/lockfile-verified.jsonl`.
The policy verdict is computed with registry access on the trusted provisioning host. The documented
Astro consumer resolves from its own documented `pnpm-workspace.yaml` policy and does not replay that
recorded verdict; pnpm still applies its default `minimumReleaseAge` to the Astro lock during
resolution, and no explicit `trustPolicy` is configured. Record the SHA-256 emitted there by
`provision-pnpm.mjs --consumer-provision-dir` and supply it to the sandbox as
`NETSPAN_CONSUMER_PROVISION_MANIFEST_SHA256`. Offline consumer verification fails closed unless
that value is a lowercase 64-character hexadecimal SHA-256 that matches `manifest.json`. The
networked registry audit and applicable provenance checks remain authoritative for advisory and
provenance verification.

## Development pins versus published consumer ranges, and reproducibility scope (B05)

The pins above — `engines.node` 26.15.1 (exact), the `packageManager` pnpm 12.31.0 identity, and the
`toolchain.lock.json` digests — are the exact DEVELOPMENT toolchain, not a consumer compatibility claim.
Because `engines.node` is pinned exactly and `engineStrict` is on, the workspace's own install and tests run
only on Node 26.15.1; cross-version behaviour for consumers is proven later (E05) by testing packed tarballs
inside outside-consumer projects on each supported runtime, not by relaxing this pin. The published packages'
supported CONSUMER ranges — Node 26 primary, 24 supported, 22 transitional — are to be recorded separately
in `docs/COMPATIBILITY.md` (authored in 01-04); no consumer-facing guidance may
hardcode the exact 26.15.1 development value or any local nvm/workstation path.

The clean-room reproducibility proof is assigned to companion plan 01-08 (`scripts/verify-reproducibility.mjs`,
run by `pnpm run verify:repro`); that script is authored and accepted (01-08). It is kept off the fast CI job and
referenced from the weekly scheduled workflow (`scheduled.yml`, 01-05). Its guarantee is deliberately
SCOPED and labelled: each run shows only that, for THIS toolchain and THESE committed
inputs on linux-x64, two genuinely independent cold clean rooms — each a fresh store and cache, never a
shared warm cache or a single common binary path — reproduce the same `pnpm-lock.yaml` digest, the same
sorted `node_modules/.pnpm` layout, and the same native pnpm binary SHA-256. It is NOT a cross-platform or
cross-version reproducibility claim; other platforms and the consumer runtime matrix are out of its scope.

## Deferred operations and acceptance

Task 1 (the provision/verify runner), Task 3A (the controlled `install`/`install:frozen` boundary), Task 3B
(the real pinned dependency install with its exact-version, registry/lockfile-integrity, licence, advisory,
peer and typecheck verification and the committed frozen lockfile) and Task 4 (the offline direct-native
mismatch-rejection, toolchain-integrity and identity test suite) are ACCEPTED on the feature branch after
independent review; `npm run typecheck` and `npm test` run green. `strictDepBuilds: true` and `allowBuilds:
{}` remain defense in depth.

A publish-capable workflow — `release.yml` — is DEFERRED to E05/E06: no publish-capable or OIDC
trusted-publishing workflow exists this phase, and `publishConfig.access: public` on the three `private:
true` packages stays inert until then. The `check:security`/`verify:foundation` security step (01-01) and the 01-08 clean-room reproducibility proof
(`verify:repro`) are built and pass in the LOCAL suite/run; the read-only CI and scheduled workflows (01-05) are
authored and SHA-pinned and their workflow-invariant TESTS pass in the local suite (the workflows themselves have
not executed). All are accepted on the feature branch after independent review; HOSTED CI has NOT RUN and a local
run does not prove hosted execution. `lint` and `format:check` (E03 rule content), the E05
cross-platform/compatibility proof, and E06 publication remain **NOT RUN** and assigned to their own plans. The Task 1 host acceptance still covers provision and verify, digest-before-execution, exact identity,
version and platform rejection, isolated verification, the closed interface, cancellation, exit status and
the legitimate workflow; the cycle-5 CLI findings are eliminated by design, not recorded as passed tests of
removed paths.
