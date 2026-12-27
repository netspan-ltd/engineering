# ADR-0002: Toolchain provisioning and integrity verification

- Status: Accepted; Task 1 formally rescoped to a named-operation runner
- Date: 2026-12-27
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

For pnpm-native settings, the empirically observed precedence is CLI `--config.<key>` > environment
> project `pnpm-workspace.yaml` > global `config.yaml`. Only the all-lower `pnpm_config_` and
all-upper `PNPM_CONFIG_` prefixes are honored; `npm_config_*` and mixed-case prefixes are not honored
for native settings. The global config home is selected by `PNPM_CONFIG_HOME`, then
`XDG_CONFIG_HOME/pnpm`, then `HOME/.config/pnpm`. User `~/.npmrc` can also supply settings such as the
registry. `XDG_DATA_HOME` controls the store location.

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

The install child receives a temporary no-auth user npmrc containing only the public registry, with
ambient npm and pnpm configuration variables removed except the preserved `PNPM_CONFIG_HOME`,
and `manage-package-manager-versions=false` and `pm-on-fail=error` set explicitly. HOME and the
existing data and configuration homes remain available; this is user-npmrc isolation, not a claim
that all project or global configuration is ignored. Absolute-path invocation avoids corepack and
implicit package-manager switching. `install` can create or update a lockfile; `install:frozen`
requires a matching existing lockfile. The install-policy suite uses synthetic local dependencies to
demonstrate these boundaries, but the `packageManager` pin causes pnpm's own
`packageManagerDependencies` metadata to be resolved from the registry, so it is not network-free.
A real lockfile created by `install` will legitimately record the pinned `@pnpm/exe.*`
`packageManagerDependencies` entries.

## Deferred operations and acceptance

The real dependency install and its version, integrity, licence, peer and typecheck verification are
**NOT RUN** and remain Task 3B, subject to the Task 2 owner package-legitimacy checkpoint.
`strictDepBuilds: true` and `allowBuilds: {}` remain defense in depth. The `verify:repro`,
`test:package`, `check:security`, `typecheck`, `test` and `lint` npm scripts remain deferred; the
`verify:foundation` chain's typecheck, test and security steps remain deferred until tools are installed.

ENG-03 Task 1 host acceptance covers provision and verify, digest-before-execution, exact identity,
version and platform rejection, isolated verification, the closed interface, cancellation, exit status
and the legitimate workflow. Cycle-5 CLI findings are eliminated by design, not recorded as passed
tests of removed paths. The install-policy suite is exercised on host as part of Task 3A, with its
independent cold review as the 3A acceptance gate. The real clean frozen install of the pinned dependency set
(with its version, integrity, licence, peer and typecheck verification) and the 01-08 reproducibility proof
are **NOT RUN** here and remain assigned to Tasks 3B/4 and 01-08 respectively. The Task 2
package-legitimacy checkpoint remains in place.
