# ESLint enforcement boundaries

## Import ordering

The JavaScript and TypeScript profiles group side-effect-only imports, `node:` imports, packages,
other absolute specifiers, and relative specifiers in that order. They sort imports and re-exports.
The TypeScript profile's `@typescript-eslint/consistent-type-imports` rule requires type-only
imports for bindings used only as types and, by default, rejects inline `import('x').T` type
annotations.

Autofix preserves the relative order of bare side-effect imports. Sorting can move a bare import
across a binding import or reorder binding imports and re-exports. Those modules can also have
side effects, so preserve authored order in modules that depend on evaluation order by disabling
the applicable sort rule for that file or import block. For example,
`/* eslint-disable simple-import-sort/imports */` preserves an order-sensitive import sequence,
including in test files. Record the dependency on evaluation order for independent `/cr` review.
If a type-only binding still needs its module to execute, express that requirement with a
separate bare import.

## Architecture policies

`restrictImports` is a named export of `@netspan/eslint-config`. Append its flat-config array
after the base or TypeScript profile. Each policy supplies its own `files` globs, including
flat-config AND groups such as `[['architecture/**', '**/*.ts']]`, and ESLint `paths` or `patterns`.
On matching TypeScript files the factory supplies the TypeScript parser and plugin so the
TypeScript rule can handle type-import specifiers, including explicit `allowTypeImports`
exceptions. Use the TypeScript profile for type-aware linting.

Flat config silently replaces the earlier options for a rule when a later matching entry supplies
new options. On matching TypeScript files, the factory turns off the core `no-restricted-imports`
rule, including any global core restrictions, and enables the TypeScript variant. Combine all
restrictions that should apply together in the effective policy, including global restrictions
that should also apply to TypeScript files.

This example policy keeps explicitly prefixed Node built-ins out of browser source. Replace the
file globs and restrictions with the project's own policy. The shared profiles activate
architecture restrictions only when a consumer adds a policy.

```js
import { restrictImports } from '@netspan/eslint-config';
import browser from '@netspan/eslint-config/browser';
import typescript from '@netspan/eslint-config/typescript';

export default [
  ...typescript,
  ...browser,
  ...restrictImports({
    files: ['web/**/*.{js,mjs,ts,tsx,mts}'],
    patterns: [{ group: ['node:*'], message: 'Use a browser-compatible dependency here.' }],
  }),
];
```

### Static lint, graph checks, and runtime

These rules inspect syntax in the current file. `no-restricted-imports` matches source strings
on static imports, re-exports, and TypeScript import-equals declarations such as
`import fs = require('node:fs')`. A dynamic import (`import()`) or a standalone CommonJS
`require()` call is outside this check. With the base profile and architecture factory alone,
inline type imports such as `type S = import('node:fs').Stats` are outside this check. The
TypeScript profile's `@typescript-eslint/consistent-type-imports` rule flags that syntax by
default. Use explicit policy entries for each spelling that matters, such as bare built-in names
alongside their `node:` forms.

ENG-07's dynamic graph boundaries are outside static lint. These rules do not resolve graph
reachability, evaluate conditional loading, or establish architectural or runtime guarantees.
The [workspace cycle check](../tests/contract/no-circular-deps.test.mjs) covers declared workspace
package dependencies and the root config consumption edges. Its acceptance status is **NOT RUN**.
Independent `/cr` review covers boundary design, transitive and dynamic loading assumptions, and
the evidence needed to support runtime claims. Consumers need integration tests to support claims
about runtime behavior.

## Testing exceptions

The testing overlay uses `no-restricted-syntax` for the following checks in supported test and spec files.

- `.only` and `.skip` member accesses rooted at `describe`, `it`, `suite`, or `test`, including
  literal bracket forms such as `describe['only']` and member chains of any depth such as
  `it.concurrent.sequential.only`. Accesses used before `.each` or `.for` are also flagged.
- Literal `only: true` and `skip: true` properties in a second-argument object literal on
  calls to those four names or their member chains. This includes quoted keys and computed
  string-literal keys such as `['skip']`.
- Direct calls named `xit`, `xtest`, or `xdescribe`.

The selectors match syntax by name. Outside static lint coverage are `skipIf`, `runIf`, `todo`
(including a test declared without a callback), `ctx.skip()`, dynamic member or option keys,
option values other than literal `true`, options supplied through variables or spreads, and calls
through renamed or namespace APIs, wrappers, or factory results such as `it.each(cases)(...)`.
TypeScript expression wrappers (as/satisfies/non-null) such as `(it as any).only`, `it!.only`,
`(it satisfies X).only`, and `{ skip: true } as const`, and template-literal callees or keys such as
``it[`only`]`` and ``{ [`skip`]: true }`` are also outside static lint coverage.
Review covers intentional exclusions and conditional execution, and runtime test results show
which tests ran. Vitest's `allowOnly: false` remains the repository's runtime guard for focused
tests. Test isolation and flakiness also require execution and review.

Flat config silently replaces the overlay's `no-restricted-syntax` selectors when a later
matching entry supplies options for that rule. Combine the overlay's selectors and any consumer
selectors in the effective rule to keep both sets of checks.

Review policy permits testing-hygiene exceptions only for skips. For a lint-detected skip, put
a rule-specific `eslint-disable-next-line no-restricted-syntax` immediately above the reported
line and include the rationale, accountable owner, and review or expiry date after `--`.

ESLint applies directives and, through `reportUnusedDisableDirectives: 'error'`, reports unused
directives and unused rule IDs in directives as errors. Independent `/cr` review enforces the
ban on broad and block testing-hygiene disables and inline rule configuration that turns off
the hygiene rule. Review also validates the justification text, owner, and review or expiry
date. Both checks are review requirements outside lint enforcement. Used directives for
unrelated rules are allowed by the testing overlay.

Independent `/cr` review is required for each new or renewed skip and for changes to the skip,
its scope, rationale, owner, or review or expiry date. Review confirms that the exception covers
one skip, that the reason and date are specific, and that an accountable owner will remove or
renew it. Remove expired exceptions or obtain a fresh review before retaining them.
