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
`provision` and `verify`, constructs its own child arguments, and forwards no caller-supplied pnpm
flags, commands or configuration. Provision calls the provisioner and verifier; verify runs the
verifier and integrity suite directly through Node. npm scripts are convenience aliases that run under
the pinned npm; the `packageManager` field remains the identity pin. The runner
preserves HOME and forwards SIGINT, SIGTERM, SIGHUP and SIGQUIT to each child's process group,
including grandchildren, reporting failure on cancellation. SIGKILL cannot be forwarded. The pnpm `--version` probe is a liveness and version sanity check
run in a private temporary working directory with a fixed-allowlist environment. It can discover
ancestor project configuration and fails closed with `ERR_PNPM_BAD_PM_VERSION` for a foreign
ancestor `packageManager`. Isolation of lifecycle-affecting settings is designed into the deferred
install operation and will be verified when that operation is implemented. Bootstrap requires the Node version
in `.nvmrc` and npm 11.21.3. The full `verify` integrity suite requires a git working tree for its
clone-based fresh-checkout test; `provision` and core check-toolchain verification do not.

Forced cancellation can prevent cleanup of a self-contained `~/.cache/pnpm-provision-*`,
`~/.cache/toolchain-check-*`, or `~/.cache/toolchain-integrity-*` temporary directory. A subsequent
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

## Deferred operations and acceptance

Task 3 will design an `install` operation using upstream `ignoreScripts` **and** `ignorePnpmfile`
to prevent dependency lifecycle scripts and pnpmfile hooks, subject to empirical verification against
pnpm 12.31.0 for direct and transitive dependencies. Initial lockfile creation requires the Task 2
owner package-legitimacy checkpoint; subsequent installs use a frozen lockfile. No install operation
is implemented here. `strictDepBuilds: true` and `allowBuilds: {}` remain defense in depth, not the
lifecycle enforcement mechanism. The `verify:repro`, `test:package`, `check:security`, `typecheck`,
`test` and `lint` npm scripts are deferred to later plans and fail closed today. The
`verify:foundation` chain's typecheck, test and security steps are deferred until the tools are
installed after Task 2.

ENG-03 Task 1 host acceptance covers provision and verify, digest-before-execution, exact identity,
version and platform rejection, isolated verification, the closed interface, cancellation, exit status
and the legitimate workflow. Cycle-5 CLI findings are eliminated by design, not recorded as passed
tests of removed paths. ENG-17 install checks (including direct and transitive lifecycle and hook
suppression), clean frozen install, the offline mismatch-rejection suite, and the 01-08 reproducibility
proof are **NOT RUN** here and remain assigned to Tasks 3/4 and 01-08 respectively. The Task 2
package-legitimacy checkpoint remains in place.
