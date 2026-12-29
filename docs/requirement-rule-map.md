# E03 requirement-to-rule map

| Requirement                               | Enforcer                                                                                                                                                                                                                                                                                                                    | Positive and negative evidence                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ENG-05 strict compilation                 | `strict` (including `noImplicitAny`), `noUncheckedIndexedAccess`, `noPropertyAccessFromIndexSignature`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`. The Node and browser profiles set distinct `lib` and `types` values.                                                                       | [Compiler fixtures](../tests/tsconfig/compiler-fixtures.test.mjs) compile valid inputs and assert diagnostic codes for implicit any, unsafe index access, omitted optional properties, missing overrides or returns, and ambient names used in the wrong environment.                                                                                             |
| ENG-06 type-aware lint                    | `@typescript-eslint/no-explicit-any`, `no-unsafe-assignment`, `no-non-null-assertion`, `no-floating-promises`, `no-misused-promises`, `no-deprecated`, `switch-exhaustiveness-check`, and `explicit-module-boundary-types` in the TypeScript profile. `reportUnusedDisableDirectives: 'error'` detects unused suppressions. | [TypeScript rules](../tests/eslint/typescript-rules.test.mjs) assert exact rule IDs for deliberate violations and clean valid examples. [Overlay tests](../tests/eslint/scope-and-overlays.test.mjs) exercise parser and environment scope.                                                                                                                       |
| ENG-07 imports and architecture           | `simple-import-sort/imports`, `simple-import-sort/exports`, `@typescript-eslint/consistent-type-imports`, and configured `no-restricted-imports` or `@typescript-eslint/no-restricted-imports`.                                                                                                                             | [Import tests](../tests/eslint/imports.test.mjs) check stable ordering and preserved side-effect import order. [Architecture tests](../tests/eslint/architecture.test.mjs) check denied and permitted imports and policy scope. The [workspace graph test](../tests/contract/no-circular-deps.test.mjs) checks manifest cycles, including a deliberate back edge. |
| ENG-08 testing hygiene                    | The testing overlay's `no-restricted-syntax` selectors flag focused and unapproved skipped tests. Vitest uses `allowOnly: false`.                                                                                                                                                                                           | [Testing hygiene fixtures](../tests/eslint/testing-hygiene.test.mjs) exercise focused tests, unjustified skips, isolated tests and line-scoped exceptions. Test execution and independent review cover isolation, flakiness and exception rationale.                                                                                                              |
| ENG-09 formatting and conflict prevention | `@netspan/prettier-config` supplies formatting defaults. The root ESLint config applies `eslint-config-prettier` last.                                                                                                                                                                                                      | [Baseline tests](../tests/prettier/config-baseline.test.mjs) check defaults and EditorConfig agreement. [Conflict checks](../tests/prettier/conflict-check.test.mjs) exercise clean and conflicting configurations. [Idempotence tests](../tests/prettier/idempotence.test.mjs) compare a second ESLint-fix/Prettier pass byte for byte and check meaning.        |

Import restrictions cover static syntax. The workspace cycle check covers declared dependencies
among the root and the three config packages. Dynamic loading and runtime boundaries require
integration tests and review. See [ESLint enforcement boundaries](enforcement-boundaries.md).

## Effective behaviour and coverage

The [contract tests](../tests/contract/snapshots.test.mjs) compare the initial E03 snapshots with
resolved ESLint rules and language options, ordered ESLint scopes with declared settings and
language options, resolved compiler options and top-level tsconfig declarations, and both the
resolved Prettier probe and full shipped export. In-memory changes to the extractor inputs prove
that drift in unsampled Prettier overrides, ESLint blocks and tsconfig declarations is detected.
The tests read the committed baselines without updating them.
The classifier treats newly enforced diagnostics, removed or modified rules and changed defaults
as breaking. It treats new opt-in profiles as additive and equivalent effective settings as patch.
The gate reports the classification and requires manual review of baseline changes.

Vitest uses V8 and requires 85% lines, statements and functions and 80% branches. Coverage includes
exactly [effective-config.mjs](../scripts/effective-config.mjs) and
[semver-classify.mjs](../scripts/semver-classify.mjs). These scripts contain the extraction,
comparison and classification logic that controls the snapshot gate. Declarative config arrays,
JSON (including snapshots), and fixtures supply inputs checked by the snapshots and the
requirement tests above.

The coverage command runs the contract tests and instruments the snapshot gate's extraction,
comparison and classification logic. Effective-configuration extraction reads configuration
from disk. The four consumer modules support real `pnpm pack` and install operations. Those
operations and child-process provenance verification fall outside that scope. The full
`verify:foundation` suite exercises their behaviour through outside-workspace install and
provenance fixtures.

- [consumer-lock.mjs](../scripts/lib/consumer-lock.mjs) is exercised against the actual lock from
  the isolated pnpm consumer and through fault-injected locks that isolate the closure predicates.
  [Outside-workspace tests](../tests/consumer/outside-workspace.test.mjs)
- [consumer-artifacts.mjs](../scripts/lib/consumer-artifacts.mjs) controls real pnpm packing and
  reads retained tarballs. The consumer tests exercise package identity, workspace-specifier
  rejection and source member hashing with deliberately altered archives.
  [Outside-workspace tests](../tests/consumer/outside-workspace.test.mjs),
  [provenance fixtures](../tests/consumer/verify-provenance.test.mjs)
- [consumer-install.mjs](../scripts/lib/consumer-install.mjs) resolves and installs the approved
  consumer closure. [Outside-workspace tests](../tests/consumer/outside-workspace.test.mjs)
- [consumer-provision.mjs](../scripts/lib/consumer-provision.mjs) seals and validates the cache and
  store used by the offline install. [Provision tests](../tests/consumer/consumer-provision.test.mjs)
- [verify-provenance.mjs](../scripts/verify-provenance.mjs) runs as a child process. Its fixtures
  assert exit status and diagnostics for valid, malformed and stale records, altered or absent
  retained archives, and archives whose recorded digests match but whose contents differ from
  the hashed inputs. [Provenance fixtures](../tests/consumer/verify-provenance.test.mjs)

The Prettier package declares a `~3.10.3` peer range. The tests exercise Prettier 3.10.3.
