# Netspan engineering configs

This workspace contains shared ESLint, TypeScript and Prettier configurations. The packages are
private and unpublished. The example below uses local tarballs.

## Node consumer example

In an empty consumer directory, create the four files below. Replace the tarball paths in the
install command with paths to your three packed artifacts. These commands use pnpm.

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
pnpm. Prettier 3.10.3 is the tested version within the declared `~3.10.3` peer range. E05 owns
validation on Node 24 and 22 and across npm, pnpm, macOS and Windows. See the
[consumer guide](docs/consumer-guide.md), [standards enforcement map](docs/standards-enforcement-map.md),
[ESLint enforcement boundaries](docs/enforcement-boundaries.md) and [SemVer policy](docs/semver-policy.md).
