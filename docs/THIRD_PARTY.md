# Third-party inventory and provenance

The root `LICENSE` is MIT, copyright 2026 netspan-ltd. The three `@netspan/*` packages are MIT and marked `private: true`; the standards were authored independently. The recorded GitHub repository identity is `netspan-ltd/engineering`. The owned npm scope is `@netspan`, currently empty; all three package names returned E404 and are unpublished. These identities are recorded here; no identity was changed.

The current pnpm licence inventory covers 204 distinct third-party dependency names across 208 installed package versions on linux-x64 / Node 26. The counts use installed package manifests matched to the project lockfile. The inventory excludes the first-party `@netspan/*` workspace packages and the pinned pnpm package manager. E05 covers compatibility beyond linux-x64 / Node 26.

This workspace ships no application. `@netspan/eslint-config` declares `typescript-eslint@8.77.0`, `globals@17.15.1` and `eslint-plugin-simple-import-sort@14.0.0` as direct dependencies. They are runtime dependencies of the config package and part of a consumer's development toolchain when the config is installed as a dev dependency.

| Current full tree licence | Packages by distinct name |
| ------------------------- | ------------------------: |
| MIT                       |                       165 |
| Apache-2.0                |                        16 |
| ISC                       |                         7 |
| BSD-2-Clause              |                         6 |
| BSD-3-Clause              |                         2 |
| BlueOak-1.0.0             |                         2 |
| CC0-1.0                   |                         2 |
| CC-BY-3.0                 |                         1 |
| MPL-2.0                   |                         3 |

E04 adds these exact-pinned root development dependency declarations. Each package is MIT-licensed.

- `astro-eslint-parser@3.2.0`, `eslint-plugin-astro@3.2.3`, and `eslint-plugin-jsx-a11y-x@0.2.1` support Astro linting and template accessibility. The ESLint config declares them as optional peers.
- `prettier-plugin-astro@1.1.2` supports Astro formatting and is an optional peer of the Prettier config.
- `prettier-plugin-tailwindcss@0.8.1` supports opt-in Tailwind class ordering through consumer composition.
- `vite@8.4.6` explicitly supplies Vitest's required peer with automatic peer installation disabled. The same version was already in the E03 development closure.

The owner-approved licence policy permits the first six licences for any package. The following named exceptions are development-only under the licence policy (D3).

- `lightningcss` and `lightningcss-linux-x64-gnu`: MPL-2.0, through vite/vitest.
- `spdx-license-ids@3.0.24`: CC0-1.0.
- `spdx-exceptions@2.5.0`: CC-BY-3.0.
- `axe-core@4.14.1` (MPL-2.0) is a dependency of `eslint-plugin-jsx-a11y-x@0.2.1`.
- `language-subtag-registry@0.3.23` (CC0-1.0) is a dependency of `language-tags@1.0.9`, which is used by `eslint-plugin-jsx-a11y-x@0.2.1`.

Consumers who opt into the `./astro` subpaths and install the Astro ESLint peers pull in `axe-core` (MPL-2.0) and `language-subtag-registry` (CC0-1.0) through the accessibility plugin. Both are development-only, name-bound licence exceptions.

The two SPDX packages are each dev-only transitive dependencies of the root's `spdx-expression-parse@4.0.0` dev dependency. The licence gate fails closed if a named exception appears in the workspace production dependency inventory or if an unrelated package carries a restricted licence.

## Required third-party notices (R02)

Required third-party notice (CC-BY-3.0): `spdx-exceptions@2.5.0` — author The Linux Foundation; contributor Kyle E. Mitchell <kyle@kemitchell.com>. From the SPDX specification: "Copyright © 2010-2015 Linux Foundation and its Contributors. Licensed under the Creative Commons Attribution License 3.0 Unported. All other rights are expressly reserved." (https://creativecommons.org/licenses/by/3.0/). `spdx-license-ids@3.0.24` — author Shinnosuke Watanabe; licensed CC0-1.0 (public-domain dedication; no attribution required). Both are dev-only transitive dependencies of `spdx-expression-parse@4.0.0` and never enter a published package.

Owner/account hardening is tracked privately.
