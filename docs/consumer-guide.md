# Consumer guide

The shared packages are private and unpublished. Use the local tarball install and
[Node consumer example](../README.md#node-consumer-example) to try them. Install ESLint and
TypeScript to satisfy the ESLint config peers, even for JavaScript-only consumers. Install
Prettier for the formatter peer and add `eslint-config-prettier` as a consumer dependency.

## Compose profiles by environment

For JavaScript alone, spread the base from `@netspan/eslint-config` before the environment
overlay. For a TypeScript project, spread `@netspan/eslint-config/typescript`, which already
includes the base. Its type-aware rules require a discoverable TypeScript project that includes
the linted files. Use the Node overlay for Node globals, with CommonJS globals scoped to
`.cjs` and `.cts`. Use the browser overlay for browser globals. It excludes common
ESLint, Prettier, Vite and Vitest config scripts. Scope overlays explicitly in mixed projects so
server files do not receive browser globals.

For a small browser consumer, install the same three local tarballs and tool peers as in the
README. Set `"type": "module"` and `"prettier": "@netspan/prettier-config"` in `package.json`.
Use the following `eslint.config.mjs`.

```js
import browser from '@netspan/eslint-config/browser';
import typescript from '@netspan/eslint-config/typescript';
import eslintConfigPrettier from 'eslint-config-prettier/flat';

export default [...typescript, ...browser, eslintConfigPrettier];
```

Use this `tsconfig.json`.

```json
{
  "extends": "@netspan/tsconfig/browser.json",
  "include": ["src/**/*.ts"]
}
```

Save the sample as `src/title.ts`.

```ts
export function pageTitle(): string {
  return document.title;
}
```

```sh
pnpm exec eslint src/title.ts
pnpm exec prettier --check src/title.ts
pnpm exec tsc -p tsconfig.json --noEmit
```

For a Node project, extend `@netspan/tsconfig/node.json` and supply your own `@types/node`
matching the runtime major. Node and browser profiles target ES2023. The Node profile includes
the Node type package and omits the DOM libraries. The browser profile includes DOM and DOM
iterable libraries and starts with an empty ambient type list. The base profile leaves the
environment-specific library and target choices to the consumer. Explicit imports and local
overrides can still introduce environment-specific types. These profiles set compiler options
and lint globals. Runtime availability, graph isolation, and bundler behaviour require their
own checks.

### Astro projects

Use `@netspan/eslint-config/astro`, `@netspan/prettier-config/astro` and
`@netspan/tsconfig/astro.json` to opt into the Astro profiles. Consumers supply the optional
peers for the Astro ESLint and Prettier subpaths they use. The ESLint subpath uses `astro`,
`astro-eslint-parser`, `eslint-plugin-astro` and `eslint-plugin-jsx-a11y-x`. The Prettier
subpath uses `prettier-plugin-astro`. The outside-workspace Astro consumer in [astro.md](astro.md) documents the consumer's own `pnpm-workspace.yaml` policy: the `sharp`-free profile (`ignoredOptionalDependencies: ['sharp']`) and the `svgo@4.1.0>css-select` security override that pulls patched `domutils`.

The E04 fixture exercised Astro 7.5.4 on Node 26.15.1 with Tailwind 4.3.5 as an opt-in variant.
See the [Astro consumer example](astro.md) for the complete files and verification limits.

## Override a rule deliberately

The README's Node example limits its `eqeqeq` override to `src/legacy.ts`. That boundary
accepts both `null` and `undefined` and intentionally treats them alike. The rule still
reports other loose comparisons in that file and retains the shared default elsewhere.
Put scoped overrides after the shared profiles, document the reason beside each change, and
keep `eslint-config-prettier/flat` last.

## Lint, format and test

ESLint owns code correctness and static policy rules. Prettier owns formatting and runs as
its own command. `eslint-config-prettier` disables conflicting ESLint rules. Prettier's
`printWidth: 100` is a wrapping preference. Constructs such as long strings and URLs can
extend past it.

The `./testing` ESLint overlay supplies the Vitest globals listed by `globals.vitest` to
supported test and spec files. `aroundEach` and `aroundAll` are absent from that list.
Import the hooks you use explicitly, including in projects that enable Vitest globals.

```js
import { aroundAll, aroundEach } from 'vitest';

aroundAll(async (runSuite) => {
  await runSuite();
});

aroundEach(async (runTest) => {
  await runTest();
});
```

ESLint cannot establish runtime correctness, resolved dependency-graph boundaries, test
isolation or flakiness, or the justification for a testing exception. See the
[02-02 standards enforcement map](standards-enforcement-map.md) and the
[02-03 ESLint enforcement boundaries](enforcement-boundaries.md) for the checks and their scope.

## Compatibility and verification

The E03 test design exercises the README's Node composition and the shared config fixtures on
Linux with Node 26.15.1, TypeScript 6.0.3, ESLint 10.17.0 and Prettier 3.10.3 using pnpm.
Prettier 3.10.3 is the tested version. The manifest declares a `~3.10.3` peer range.
The E05 compatibility matrix verified the listed Node 24 and 22 tuples with npm and pnpm on Ubuntu,
macOS and Windows. See the [compatibility targets](COMPATIBILITY.md) and
[tested tuple and export list](semver-policy.md).

Hosted CI's foundation gate packs and checks the three packages, compares the consumer closure
with the tracked lockfile and uses E02 licence and advisory checks before a frozen offline
install. The seed retains platform-optional resolutions approved in the lockfile and pnpm
selects which optional packages to install. It then runs the README example using the local
consumer tools.

Private artifact provenance is a separate acceptance and release gate. Hosted CI only exercises
the verifier with fixture evidence. For acceptance, verify the retained tarballs that will be
installed or promoted. See the [private evidence format and command](semver-policy.md#private-artifact-provenance).
