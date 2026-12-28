# Standards enforcement map

The ESLint profiles report static diagnostics. The compiler, test runner, packaging checks and independent review each enforce additional requirements.

The root `lint`, `format:check` and `test:fixtures` scripts currently report `NOT RUN (E03)` and exit non-zero. Acceptance stays **NOT RUN** until the results are evidenced and independently reviewed at the exact SHA.

| Standard | Enforcement mechanism |
| --- | --- |
| ENG-05. Strict TypeScript and environment-specific types | `@netspan/tsconfig` enables `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, `useUnknownInCatchVariables` and `noPropertyAccessFromIndexSignature`. `module`, `moduleResolution` and `verbatimModuleSyntax` set the module contract. The Node and browser overlays set the target, libraries and ambient types. Compiler fixtures assert the expected diagnostics and environment boundaries. |
| ENG-06. Avoid explicit `any` and unsafe assignments | `@typescript-eslint/no-explicit-any` flags explicit `any`. `@typescript-eslint/no-unsafe-assignment` flags assignments from `any` to typed or inferred destinations. |
| ENG-06. Handle nullable values | `@typescript-eslint/no-non-null-assertion` flags assertions that bypass null checks. The compiler's `strictNullChecks` checks ordinary nullable use. |
| ENG-06. Handle promises | `@typescript-eslint/no-floating-promises` flags unhandled promise expressions. `@typescript-eslint/no-misused-promises` flags promises in contexts such as synchronous callbacks and conditions. |
| ENG-06. Avoid deprecated APIs | `@typescript-eslint/no-deprecated` flags uses based on deprecation information available to TypeScript. |
| ENG-06. Cover union cases | `@typescript-eslint/switch-exhaustiveness-check` flags missing cases in switches over unions or enums. |
| ENG-06. Declare module boundary types | `@typescript-eslint/explicit-module-boundary-types` requires types on exported functions and public class methods where the rule applies. |
| ENG-06. Core correctness | `eqeqeq` flags coercive equality, `no-debugger` flags debugger statements, `no-dupe-else-if` flags redundant branches, and `no-unsafe-finally` flags control flow that can override pending returns or throws. The JS-only `no-undef` flags undeclared references. TypeScript checks name resolution for typed files. |
| ENG-06. Lint exceptions | ESLint reports unused disable directives as errors. The rule fixtures reject inline ESLint directives. Independent review checks that any exception in project code is narrowly scoped and justified. |
| ENG-04 and ENG-10. Package exports, lint scope and environment isolation | Pack and manifest tests check declared package boundaries. ESLint API tests load the real subpaths, assert exact rule IDs and exercise parser selection, globals, and generated and consumer-declared ignores. Plan 02-05 will add repository self-hosting and a check for circular dependencies in that composition (**NOT RUN**). |
| ENG-07. Import and architecture boundaries | Plan 02-03 adds deterministic import grouping and sorting with `simple-import-sort` and the configurable `restrictImports` factory for `no-restricted-imports` (**NOT RUN** for acceptance). See [ESLint enforcement boundaries](enforcement-boundaries.md) for static, graph and runtime coverage. |
| ENG-08. Testing hygiene | Plan 02-03 adds AST selectors for focused and skipped test forms and reports unused disable directives as errors (**NOT RUN** for acceptance). Vitest's `allowOnly: false` guards focused tests at runtime. See [ESLint enforcement boundaries](enforcement-boundaries.md) for the exact forms covered and the independent review policy. |
| ENG-09. Formatting and idempotence | Plan 02-04 will add the Prettier baseline, check for conflicts in the effective ESLint config, and compare formatter output across successive passes (**NOT RUN**). |
| ENG-12, ENG-13, ENG-14 and ENG-20. Behavioural contract | Plan 02-05 will add effective config snapshots, requirements-derived fixtures, coverage measurements, runnable consumer examples and tests for SemVer classification and migration notices (**NOT RUN**). |
| ENG-02, ENG-03, ENG-17 and ENG-21. Toolchain, supply chain and acceptance | Foundation checks verify toolchain pins and dependency policy. Security checks and the exact-SHA independent review gate cover acceptance evidence. |

## Profile scope and peers

`@netspan/eslint-config` (`.`) applies the JavaScript profile. `./typescript` includes the base and applies the TypeScript parser and `projectService` to `.ts`, `.tsx`, `.mts` and `.cts` files. Those files must belong to a discoverable TypeScript project. Compose `./node` with the JavaScript base for Node config scripts. Explicit `.cjs` and `.cts` paths also receive Node's CommonJS globals. `./browser` supplies browser globals to `.js`, `.mjs`, `.ts`, `.tsx` and `.mts` files, with exclusions for `eslint.config.*`, `prettier.config.*`, `vite.config.*` and `vitest.config.*`. `./testing` supplies readonly globals from `globals.vitest` to supported `*.test.*` and `*.spec.*` source files when the project uses Vitest's globals mode.

Both `eslint` (`^10.17.0`) and `typescript` (`>=5.9.3 <6.1.0`) are required package peers. Consumers importing only `.` are still expected to satisfy the TypeScript peer. The profile tests run with TypeScript installed.

The base excludes `dist/` and `coverage/` directories. Project-specific exclusions belong in the consuming flat config. The fixture suites target files under `tests/**/fixtures/**` directly. Plan 02-05 will exclude those paths from the repository's ordinary lint inputs (**NOT RUN**).

## What ESLint cannot enforce

- Runtime correctness, promise outcomes, input validation and side effects need executable tests and review.
- Resolved dependency reachability, circular dependencies and runtime boundaries need graph analysis and integration checks. Static import restrictions have limited visibility into computed import specifiers and transitive edges.
- Test flakiness, isolation and the justification for an exception need repeatable execution and independent review.
- Install provenance, lockfile integrity, packed bytes, compatibility across toolchain tuples and release permissions need toolchain, packaging, security and release checks.
- Review independence, approval of the exact tree, and whether results support a baseline or release need the acceptance process described in [CONTRIBUTING.md](../CONTRIBUTING.md).
