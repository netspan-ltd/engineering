# Astro consumer example

Create the nine files below in an empty consumer directory. The `@netspan` packages are
private and unpublished, currently at pre-release version `0.0.0`. The `^0.1.0` registry
ranges in `package.json` only illustrate a future post-release install. To run the example
locally, replace the three `@netspan` ranges with `file:`
references to your local package tarballs, then install the development dependencies.

From the consumer directory, run `pnpm run format` against the source files before generating
Astro output, then run `pnpm run check`, `pnpm run lint` and `pnpm run build`.

### `package.json`

```json
{
  "name": "netspan-astro-consumer",
  "private": true,
  "type": "module",
  "scripts": {
    "check": "astro check",
    "build": "astro build",
    "lint": "eslint .",
    "format": "prettier --check ."
  },
  "devDependencies": {
    "astro": "7.5.4",
    "@astrojs/check": "0.9.12",
    "typescript": "6.0.3",
    "@types/node": "26.6.12",
    "eslint": "10.17.0",
    "prettier": "3.10.3",
    "astro-eslint-parser": "3.2.0",
    "eslint-plugin-astro": "3.2.3",
    "eslint-plugin-jsx-a11y-x": "0.2.1",
    "prettier-plugin-astro": "1.1.2",
    "eslint-config-prettier": "10.2.0",
    "@netspan/eslint-config": "^0.1.0",
    "@netspan/prettier-config": "^0.1.0",
    "@netspan/tsconfig": "^0.1.0"
  }
}
```

The tool versions above are pinned to the exact tested tuple for the qualified profile.
You may widen them within the shared configs' peer ranges at your own risk. E05 completed the
broader compatibility matrix, including the listed Node 24 and 22 tuples with npm and pnpm on
Ubuntu, macOS and Windows. Astro consumer coverage is verified only for Astro 7.5.4 on Ubuntu.
See the [SemVer policy](semver-policy.md#verified-compatibility).

For the optional Tailwind add-on, install `tailwindcss@^4.3.5` and `@tailwindcss/vite@^4.3.5`.
Add `prettier-plugin-tailwindcss@^0.8.1` if you also want class sorting where the plugin
supports it.

### `pnpm-workspace.yaml`

```yaml
ignoredOptionalDependencies:
  - sharp
overrides:
  'svgo@4.1.0>css-select': '7.0.0'
```

Astro's build pulls `svgo`, with a vulnerable default resolution of
`astro` -> `svgo@4.1.0` -> `css-select@6.0.0` -> `domutils@3.2.2`. Versions of `domutils`
at or below 4.0.2 are affected by the HIGH CPU-DoS advisories GHSA-42h4-gpjh-8xhf and
GHSA-67qx-9g9r-35qr, both fixed in `domutils@4.1.0`. The override pins `css-select` to
`7.0.0` only under `svgo@4.1.0`, which pulls in patched `domutils@4.1.2` through the same
dependency chain. `css-select@7.0.0` is BSD-2-Clause and already covered by the licence
policy without a new exception. This temporary major-version override carries no guarantee
of upstream compatibility. Reassess it before removal once `svgo` ships a release that
resolves a patched `domutils` natively. Because the override is scoped to `svgo@4.1.0`, run `pnpm audit --audit-level=high` after any dependency or lockfile update: a future `svgo` release outside that scope would need the override widened.

### `eslint.config.mjs`

```js
import astro from '@netspan/eslint-config/astro';
import prettier from 'eslint-config-prettier';

export default [...astro, prettier];
```

### `prettier.config.mjs`

```js
export { default } from '@netspan/prettier-config/astro';
```

To opt into Tailwind class sorting, import the shared object with
`import base from '@netspan/prettier-config/astro';` and export an object that spreads `base`,
sets `plugins: [...base.plugins, 'prettier-plugin-tailwindcss']`, and sets
`tailwindStylesheet: './src/styles/global.css'`. Point that option at your Tailwind CSS entry
point, for example a `src/styles/global.css` containing `@import 'tailwindcss';`.

This is ENG-09 Mode B. Tailwind class ordering is opt-in through consumer composition with
`prettier-plugin-tailwindcss`. It does not apply inside `.astro` files at the tested versions
(`prettier@3.10.3`, `prettier-plugin-astro@1.1.2`, `prettier-plugin-tailwindcss@0.8.1`). Their
classes keep the written order, without an error. Use it for HTML or JSX. Sorting is tested on
HTML only. Native `.astro` sorting is deferred until an upstream release supports it.

### `tsconfig.json`

```json
{
  "extends": "@netspan/tsconfig/astro.json",
  "include": [".astro/types.d.ts", "src/**/*"],
  "exclude": ["dist"]
}
```

Consumers provide `astro` and their own `@types/node` when the project needs Node ambient
types. Select the `@types/node` major that matches the runtime. Run `pnpm exec astro sync`
to generate `.astro/types.d.ts` for the TypeScript project.

### `astro.config.mjs`

```js
// Optional for Tailwind: import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

export default defineConfig({ output: 'static' });
```

For Tailwind, enable the optional import, add `vite: { plugins: [tailwindcss()] }` to the
Astro config, and import the stylesheet from your page or shared layout frontmatter.

### `.prettierignore`

```
/.astro/
/dist/
/pnpm-lock.yaml
/pnpm-workspace.yaml
```

Generated Astro output, the build output, and the lockfiles are not formatted. With this file
in place, `pnpm run format` (`prettier --check .`) checks only the source files and succeeds
verbatim.

### `src/pages/index.astro`

```astro
---
import Card from '../components/Card.astro';

interface Item {
  title: string;
  count: number;
}

const item: Item = { title: 'Available items', count: 3 };
const badge =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 48 48%22%3E%3Ccircle cx=%2224%22 cy=%2224%22 r=%2224%22 fill=%22blue%22/%3E%3C/svg%3E';
---

<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Astro consumer example</title>
  </head>
  <body>
    <main>
      <h1>Astro consumer example</h1>
      <img src={badge} alt="Blue circle" width="48" height="48" />
      <p>
        <a href="#inventory">View inventory</a>
      </p>
      <div id="inventory">
        <Card title={item.title} count={item.count} />
      </div>
    </main>
  </body>
</html>
```

### `src/components/Card.astro`

```astro
---
interface Props {
  title: string;
  count: number;
}

const { title, count } = Astro.props;
---

<article data-card>
  <h2>{title}</h2>
  <p>{count}</p>
</article>
```

## Composition and safe overrides

Place scoped ESLint overrides after the shared Astro profile. Scope any `astro/*` rule
overrides to `**/*.astro` or a narrower set of Astro files so those rules stay within the
profile's parser and plugin scope. Record the reason for each override next to it so the
exception remains specific to the code that needs it. Keep `eslint-config-prettier` last
so Prettier owns formatting.

Spread the shared Prettier config and retain its `.astro` parser override when composing local
options. If you enable Tailwind class ordering, keep `prettier-plugin-tailwindcss` last so it
can compose with the Astro plugin. Preserve the generated types and source includes when
extending the TypeScript overlay so Astro can check the project files.

## Image optimization and the tested install profile

The verified consumer profile explicitly excludes Astro's optional `sharp` image optimizer
using `ignoredOptionalDependencies: ['sharp']` in the consumer's `pnpm-workspace.yaml`.
This documented consumer choice was verified with Astro 7.5.4 and pnpm 12.31.0.
It keeps the install closure within the approved, licence-vetted dependency set and avoids
pulling in `sharp`'s native `@img/*` and libvips packages.

The verified profile also pins the `svgo@4.1.0>css-select` security override documented above,
keeping the dev-tool closure on patched `domutils`.

For the documented Astro 7.5.4 example with npm 11.21.3, plain `npm install` skips both
pnpm controls because npm does not read `pnpm-workspace.yaml`. Without the `sharp` exclusion,
npm installs `sharp` (for example, 0.35.6 at the time of writing) and its `@img/sharp*` binary
packages, which bundle the LGPL-licensed libvips native library. The pnpm profile deliberately
avoids this licence consideration. Without the `svgo@4.1.0>css-select: 7.0.0` override, npm
keeps the older `domutils@3.2.2` via `css-select@6.0.0`. That version is affected by
GHSA-42h4-gpjh-8xhf and GHSA-67qx-9g9r-35qr, both fixed in `domutils@4.1.0`. The vetted pnpm
closure pins patched `domutils@4.1.2`. Plain `npm install` may also resolve other transitive
dependencies to newer versions than those recorded in the vetted `pnpm-lock.yaml` closure.

The profile's security and licence guarantees are verified only under pnpm with the documented
`pnpm-workspace.yaml`. To get the same security and licence posture, npm consumers must add
equivalent `overrides` to their own `package.json`, as shown below.

```json
{
  "overrides": {
    "astro": {
      "sharp": "<0.0.0-0"
    },
    "svgo@4.1.0": {
      "css-select": "7.0.0"
    }
  }
}
```

The repository's closure-validated npm smoke test applies `overrides` solely to demonstrate
that npm can reach the vetted closure. A default npm install still resolves dependencies as
described above.

Use plain `<img>` as the example does. This profile excludes built-in `sharp`-based image
optimization through `astro:assets` or `<Image>`. If you require that optimization, you are
outside the currently verified profile and must independently vet `sharp`'s dependency
closure, including the LGPL-3.0-or-later `@img/sharp-libvips-*` packages.

This configuration is qualified for the tested pnpm 12.31.0 and Astro dependency combination.
The E05 consumer smoke does not install the Tailwind add-on. It is exercised only by the in-repository fixture, which the E05 matrix runs as part of the repository suite on the Ubuntu Node 26.15.1 leg. Qualification of the add-on with other package managers, pnpm majors, Node versions, operating systems and Astro dependency combinations is deferred to a future matrix expansion in E06. In pnpm 13 the `ignoredOptionalDependencies` field is replaced by
`:optional` selectors in `overrides`; this profile targets pnpm 12.31.0, where
`ignoredOptionalDependencies` is current.

## Tested tuple and limitations

The E04 fixture exercised Astro 7.5.4 on Node 26.15.1 with Tailwind 4.3.5 as an opt-in variant.
The example now pins the exact tested tool versions shown above. Compatibility evidence is
limited to the tested tuple.

Within `.astro` files, type-aware ESLint covers frontmatter and templates. Inline client
scripts receive lint rules with type-aware rules disabled. Accessibility rules apply only
to templates and use `eslint-plugin-jsx-a11y-x`, currently a 0.x dependency. At the tested
Mode B versions, Tailwind class sorting leaves `.astro` class order intact.

E05 completed the full compatibility and external-tarball matrix, including the listed Node 24 and
22 tuples with npm and pnpm on Ubuntu, macOS and Windows. Astro compatibility is verified only for
7.5.4 on Ubuntu.
See the [SemVer policy](semver-policy.md#verified-compatibility).
