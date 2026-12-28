# Threat model

All controls below are **NOT RUN** until evidence is recorded and independently reviewed. Future controls are identified as such. The Status column tracks the Phase 1 acceptance gate, which stays **NOT RUN** (hosted CI has not run and the phase is not yet closed); where a mitigation is already built, its local tests pass and it was independently reviewed per plan, the row text says so.

## Assets

- The packages intended for publication, currently private.
- The committed lockfile and pinned direct-native toolchain.
- The future publish path and maintainer credentials.

## Trust boundaries

A PR contributor supplies changes to repository files. A CI runner executes repository workflows. The registry supplies dependencies and may eventually receive packages. A maintainer laptop holds local configuration and credentials. A future publish job would cross from CI into the registry using a separately configured trust relationship.

## STRIDE threat table

| ID | STRIDE category | Scenario | Control | Verifying test or owner action | Status | Residual risk |
| --- | --- | --- | --- | --- | --- | --- |
| T1 | Tampering | A malicious or compromised dependency enters the project. | The 01-03 legitimacy checkpoint and the licence and audit gate in `check-security.mjs`. | Complete the checkpoint and run the security gate. | NOT RUN | Review and audit data can miss malicious behaviour. |
| T2 | Spoofing | A substituted toolchain executes untrusted code. | Direct-native `@pnpm/exe` is pinned by `pnpmNativeSha256` and `pnpmExeTarballIntegrity` in `toolchain.lock.json`; `check-toolchain.mjs` verifies it before execution. | Run the toolchain verification tests. | NOT RUN | A compromised trusted pin or verification environment remains a risk. |
| T3 | Elevation of privilege | A compromised or accidental publish releases a package. | No publish path exists; Changesets is versioning-only. The combination tested by `tests/changesets/no-publish.test.mjs` and package `private:true` prevents publication. | Run the no-publish test; the read-only workflow-invariant tests (`tests/workflows/workflow-invariants.test.mjs`, 01-05) are built and pass in the local `verify:foundation` suite (hosted CI NOT RUN). | NOT RUN | A maintainer could change the controls or publish outside this repository. |
| T4 | Spoofing | A local npm registry token on a maintainer machine enables an unintended release. | OWNER ACTION: remove or scope the token in `~/.npmrc` and enable publish 2FA. | Owner verifies the action recorded in 01-01 OWNER-VERIFICATION.md. | NOT RUN | Other credentials or a compromised laptop could still be abused. |
| T5 | Information disclosure | A secret or private file enters a published tarball. | `check-security.mjs` secret scan and `private-scan.mjs`; future E06 packaging `files`/`.npmignore` allowlist. | Run security and private-scan tests; verify the packaging allowlist in E06. | NOT RUN | Scanners can miss unknown secrets; the packaging control is future work. |
| T6 | Elevation of privilege | An untrusted PR gains write or publish access. | OWNER settings: branch/tag rulesets, default workflow permissions read, Actions can create/approve PRs off, and fork-PR approval; read-only workflow invariants (`tests/workflows/workflow-invariants.test.mjs`, 01-05, built). | Owner verifies settings; the workflow-invariant tests are built and pass locally (hosted CI NOT RUN). | NOT RUN | Repository tests cannot enforce owner-controlled settings or prevent all CI compromise. |
| T7 | Spoofing | A GitHub action tag is moved to untrusted code. | Actions are pinned by 40-hex commit SHA in `ci.yml`/`scheduled.yml` and enforced by `tests/workflows/workflow-invariants.test.mjs` (01-05, built). | Run the workflow-invariant tests (built; pass locally). Hosted CI NOT RUN. | NOT RUN | A pinned commit or its upstream dependencies may itself be compromised. |
| T8 | Tampering | A config change silently weakens consumers. | Config snapshot tests are DEFERRED to E03. | Implement and review E03 snapshot tests. | NOT RUN | Consumer behaviour is not yet protected by these snapshots. |
| T9 | Tampering | A poisoned lockfile changes resolved dependencies. | Committed lockfile, frozen install, and the clean-room reproducibility proof (`scripts/verify-reproducibility.mjs`, run by `pnpm run verify:repro`, 01-08, built). | Review lockfile changes and run the reproducibility proof (built; passes locally, hosted CI NOT RUN). | NOT RUN | A reproducible lockfile can still consistently contain a malicious dependency. |

## Defence in depth

Config gates, and the workflow-invariant tests (01-05, built), catch mistakes in the repository's own files, but cannot enforce repository or organization protections. Branch/tag rulesets, default workflow permissions set to read, “Actions can create/approve PRs” set to off, fork-PR approval, and OIDC subject/trust configuration are owner-UI settings tracked in 01-01 OWNER-VERIFICATION.md and gate the first public push. These controls complement the executable gates. The id-token/publish policy is extensible in E06 through the future, empty release-workflow allowlist without weakening ordinary CI.
