# Third-party inventory and provenance

The root `LICENSE` is MIT, copyright 2026 netspan-ltd. The three `@netspan/*` packages are MIT and marked `private: true`; the standards were authored independently. The recorded GitHub repository identity is `netspan-ltd/engineering`. The owned npm scope is `@netspan`, currently empty; all three package names returned E404 and are unpublished. These identities are recorded here; no identity was changed.

The current pnpm licence inventory of the full development closure covers 416 distinct third-party dependency names across 443 installed package versions on linux-x64 / Node 26. The counts use installed package manifests matched to the project lockfile. The inventory excludes the first-party `@netspan/*` workspace packages and the pinned pnpm package manager. E05 covers compatibility beyond linux-x64 / Node 26.

This workspace ships no application. `@netspan/eslint-config` declares `typescript-eslint@8.77.0`, `globals@17.15.1` and `eslint-plugin-simple-import-sort@14.0.0` as direct dependencies. They are runtime dependencies of the config package and part of a consumer's development toolchain when the config is installed as a dev dependency.

| Current full tree licence | Packages by distinct name |
| ------------------------- | ------------------------: |
| MIT                       |                       350 |
| Apache-2.0                |                        16 |
| ISC                       |                        17 |
| BSD-2-Clause              |                        14 |
| BSD-3-Clause              |                         5 |
| BlueOak-1.0.0             |                         6 |
| CC0-1.0                   |                         3 |
| CC-BY-3.0                 |                         1 |
| MPL-2.0                   |                         3 |
| 0BSD                      |                         1 |

E04 adds these exact-pinned root development dependency declarations. Each package is MIT-licensed.

- `astro-eslint-parser@3.2.0`, `eslint-plugin-astro@3.2.3`, and `eslint-plugin-jsx-a11y-x@0.2.1` support Astro linting and template accessibility. The ESLint config declares them as optional peers.
- `prettier-plugin-astro@1.1.2` supports Astro formatting and is an optional peer of the Prettier config.
- `prettier-plugin-tailwindcss@0.8.1` supports opt-in Tailwind class ordering through consumer composition. It does not order classes inside `.astro` files with `prettier@3.10.3` and `prettier-plugin-astro@1.1.2`: they keep the written order, without an error. Ordering is tested on HTML only. Native `.astro` ordering is deferred until an upstream release supports it.
- `vite@8.4.6` explicitly supplies Vitest's required peer with automatic peer installation disabled. The same version was already in the E03 development closure.

The owner-approved licence policy permits the first six licences for any package. The following named exceptions are development-only under the licence policy (D3).

- `lightningcss` and `lightningcss-linux-x64-gnu`: MPL-2.0, through vite/vitest.
- `spdx-license-ids@3.0.24`: CC0-1.0.
- `spdx-exceptions@2.5.0`: CC-BY-3.0.
- `axe-core@4.14.1` (MPL-2.0) is a dependency of `eslint-plugin-jsx-a11y-x@0.2.1`.
- `language-subtag-registry@0.3.23` (CC0-1.0) is a dependency of `language-tags@1.0.9`, which is used by `eslint-plugin-jsx-a11y-x@0.2.1`.

Consumers who opt into the `./astro` subpaths and install the Astro ESLint peers pull in `axe-core` (MPL-2.0) and `language-subtag-registry` (CC0-1.0) through the accessibility plugin. Both are development-only, name-bound licence exceptions.

The two SPDX packages are each dev-only transitive dependencies of the root's `spdx-expression-parse@4.0.0` dev dependency. The licence gate fails closed if a named exception appears in the workspace production dependency inventory or if an unrelated package carries a restricted licence.

The owner also approved two development-only exceptions that are bound to exact versions. The licence gate fails closed on any other version of either package.

- `mdn-data@2.0.28` and `mdn-data@2.27.1` (CC0-1.0) enter through the Astro test fixture, from `astro@7.5.4` through `svgo` and `css-tree`.
- `tslib@2.9.1` (0BSD) is installed on linux-x64 through the Astro test fixture, from `@astrojs/check@0.9.12` through `@astrojs/language-server`, `@astrojs/astro2tsx` and the `@emnapi` runtime packages. The lockfile also reaches it from the root's `astro-eslint-parser` and `prettier-plugin-astro` dev dependencies, through a WebAssembly compiler binding that is not installed on linux-x64.

## Dependency closures and verification

The table lists four separately measured closures.

| Closure           | Names | Versions | Contents                                                                                   |
| ----------------- | ----: | -------: | ------------------------------------------------------------------------------------------ |
| Full development  |   416 |      443 | Everything the monorepo installs, including the Astro test fixture                         |
| Production        |    94 |       98 | The workspace's `--prod` inventory                                                         |
| External consumer |    97 |      101 | A non-Astro consumer of the packed packages, outside this repository                       |
| Astro consumer    |   351 |      379 | An Astro consumer of the packed packages (sharp-excluded profile), outside this repository |

The [documented sharp-free profile](astro.md) excludes Astro's optional `sharp` image optimizer through `ignoredOptionalDependencies: ['sharp']` in the consumer's own `pnpm-workspace.yaml`, and the verified closure contains no `sharp` or `@img/*` packages. Consumers who require sharp-based image optimization must vet that closure themselves because it falls outside the verified profile. The native `@img/*` family pulled in by `sharp@0.35.x` includes `@img/sharp-libvips-*` and `@img/sharp-wasm32` under LGPL-3.0-or-later, a licence outside the current policy. A negative control in the consumer test confirms that the approval predicate rejects the closure resolved with `sharp` included.

The production inventory has base-allowlist licences only. The licence gate fails closed if a development-only exception appears in it.

The private Astro test fixture (`tests/astro/fixtures/site`, `private: true`) exists only to test the Astro profile. It is not shipped, and consumers never install it. It accounts for the growth from the 204 names previously recorded here: 212 of the 416 names are present only because of it. The `--filter` command under "Reproducing the figures" reports 205 names without the fixture, one more than 204, because it still counts `jiti`. The fixture brings `jiti` in as a dependency of Tailwind, and the lockfile also resolves it as an optional peer of the root's `eslint` and `vite`, so it remains in the filtered result. The fixture's dependencies remain subject to the licence gate.

### Method

pnpm reads the licence declared by each installed package manifest for the packages in the lockfile. "Names" counts distinct package names and "versions" counts distinct name and version pairs. The figures were taken on linux-x64 with Node 26.15.1 and pnpm 12.31.0, and exclude the first-party `@netspan/*` packages and pnpm itself.

### Reproducing the figures

Run these from the repository root with the workspace installed. Each `licenses list` command prints JSON grouped by licence.

```sh
# Full development closure
pnpm -r licenses list --json
# Production closure
pnpm -r licenses list --prod --json
# Development closure without the Astro test fixture
pnpm -r --filter '!@netspan-fixture/astro-site' licenses list --json
# External and Astro consumer closures: the gate
pnpm exec vitest run tests/consumer/outside-workspace.test.mjs
```

The consumer gate does not print closure sizes. This script resolves and installs the non-Astro consumer and reports 97 names and 101 versions. Like the test, it needs a provisioned pnpm store.

```sh
node --input-type=module --eval "
import { collectLicences } from './scripts/check-security.mjs';
import { controlledPnpm, withConsumerTemp } from './scripts/lib/consumer-artifacts.mjs';
import { installConsumer, prepareConsumer, resolveConsumerLock } from './scripts/lib/consumer-install.mjs';
withConsumerTemp((temp) => {
  const { pnpm, offline } = controlledPnpm(temp);
  const consumer = prepareConsumer(temp, pnpm);
  const { bytes } = resolveConsumerLock(pnpm, consumer, { offline });
  installConsumer(pnpm, consumer, bytes);
  const { full } = collectLicences((args) => JSON.parse(pnpm(args, consumer.cwd)));
  const external = full.filter(({ name }) => name.startsWith('@netspan/') === false);
  console.log(new Set(external.map(({ name }) => name)).size, 'names', external.length, 'versions');
});
"
```

The Astro version of the script uses `prepareConsumer(temp, pnpm, 'astro')` and `resolveFreshConsumer`,
resolving the consumer's own documented policy (the `svgo@4.1.0>css-select` security override and the
`sharp` exclusion) rather than the monorepo seed, installing with the same offline mode in which it
resolves: run online it installs from the network, and it needs the provisioned pnpm store only for
offline verification. It reports 351
names and 379 versions; the name count is stable, while the transitive version count is a point-in-time
snapshot of the fresh resolution.

```sh
node --input-type=module --eval "
import { collectLicences } from './scripts/check-security.mjs';
import { controlledPnpm, withConsumerTemp } from './scripts/lib/consumer-artifacts.mjs';
import { installConsumer, prepareConsumer, resolveFreshConsumer } from './scripts/lib/consumer-install.mjs';
withConsumerTemp((temp) => {
  const { pnpm, offline } = controlledPnpm(temp);
  const consumer = prepareConsumer(temp, pnpm, 'astro');
  const { bytes } = resolveFreshConsumer(pnpm, consumer, { offline });
  installConsumer(pnpm, consumer, bytes, { offline });
  const { full } = collectLicences((args) => JSON.parse(pnpm(args, consumer.cwd)));
  const external = full.filter(({ name }) => name.startsWith('@netspan/') === false);
  console.log(new Set(external.map(({ name }) => name)).size, 'names', external.length, 'versions');
});
"
```

### Required-peer production licence coverage

Licence coverage of the published packages' required peers is a mandatory property, separate from the production inventory. That inventory does not include every required peer: `prettier`, required by `@netspan/prettier-config`, is absent from it. The external consumer closure is resolved with the required peers (`eslint`, `typescript`, `prettier`) and the approved tool set, and the consumer test licence-checks what it installs. All 97 names currently have base-allowlist licences: MIT 72, Apache-2.0 12, ISC 5, BSD-2-Clause 5, BlueOak-1.0.0 2 and BSD-3-Clause 1.

The outside-workspace consumer test now uses `requiredProductionClosure` in `scripts/lib/consumer-lock.mjs` to compute the packed configs' required-peer production closure. It starts from each config's production dependencies and resolved required peers (`eslint`, `prettier` and `typescript`); the configs' own optional peers (`astro` and its ESLint/Prettier plugins) are not roots. It then follows each reached package's dependency and optional-dependency edges transitively, so an optional peer that a required package resolves transitively (for example `fdir`'s `picomatch`) is included. The closure over-includes rather than under-includes, so there is no enforcement gap. The test applies the production policy to every package in the closure, allowing only base-allowlist licences and rejecting named development-only exceptions. All 94 names across 98 versions pass. The licence counts by package version are MIT 72, Apache-2.0 13, ISC 5, BSD-2-Clause 5, BlueOak-1.0.0 2 and BSD-3-Clause 1.

Two negative controls verify the boundary. The first confirms that the full Astro consumer closure contains `axe-core` (MPL-2.0) through the optional accessibility peer and that the required-peer closure excludes it and every other development-only exception name. The second passes a synthetic MPL-2.0 package through the same enforcement helper and confirms that it is rejected.

The outside-workspace Astro consumer is built from the example in `docs/astro.md`, resolved fresh from
its own documented policy (the `svgo@4.1.0>css-select` override, which pulls patched `domutils@4.1.2`,
and the `sharp` exclusion), and installed frozen from that resolution. It establishes the wider
sharp-excluded profile at 351 names across 379 installed versions.

## Required third-party notices (R02)

Required third-party notice (CC-BY-3.0): `spdx-exceptions@2.5.0` — author The Linux Foundation; contributor Kyle E. Mitchell <kyle@kemitchell.com>. From the SPDX specification: "Copyright © 2010-2015 Linux Foundation and its Contributors. Licensed under the Creative Commons Attribution License 3.0 Unported. All other rights are expressly reserved." (https://creativecommons.org/licenses/by/3.0/). `spdx-license-ids@3.0.24` — author Shinnosuke Watanabe; licensed CC0-1.0 (public-domain dedication; no attribution required). Both are dev-only transitive dependencies of `spdx-expression-parse@4.0.0` and never enter a published package.

Owner/account hardening is tracked privately.
