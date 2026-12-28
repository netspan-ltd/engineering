# Third-party inventory and provenance

The root `LICENSE` is MIT, copyright 2026 netspan-ltd. The three `@netspan/*` packages are MIT and marked `private: true`; the standards were authored independently. The recorded GitHub repository identity is `netspan-ltd/engineering`. The owned npm scope is `@netspan`, currently empty; all three package names returned E404 and are unpublished. These identities are recorded here; no identity was changed.

The recorded E02 pnpm licence inventory covers 165 distinct third-party dependency names across 169 installed package versions on linux-x64. Hashery, hookified, ignore and eslint-visitor-keys each resolved to two versions. That lockfile snapshot held 213 package entries, with 17 for the pinned pnpm package manager itself (pnpm and its @pnpm/exe.* platform variants) and 196 in the project dependency graph. Of those 196, 27 were optional packages for other platforms. The owned `@netspan/*` workspace packages are first-party and excluded from this inventory. The counts below reflect that snapshot. No cross-platform or cross-Node compatibility is claimed beyond linux-x64 / Node 26 (E05 covers that).

This workspace ships no application. `@netspan/eslint-config` declares `typescript-eslint@8.77.0`, `globals@17.15.1` and `eslint-plugin-simple-import-sort@14.0.0` as direct dependencies. They are runtime dependencies of the config package and part of a consumer's development toolchain when the config is installed as a dev dependency.

| Full tree third-party licence | Packages by distinct name |
| ----------------------------- | ------------------------: |
| MIT                           |                       131 |
| Apache-2.0                    |                        14 |
| ISC                           |                         7 |
| BSD-2-Clause                  |                         5 |
| BSD-3-Clause                  |                         2 |
| BlueOak-1.0.0                 |                         2 |
| CC0-1.0                       |                         1 |
| CC-BY-3.0                     |                         1 |
| MPL-2.0                       |                         2 |

The owner-approved licence policy permits the first six licences for any package. The following named exceptions are development-only, as a licence-policy decision alongside MPL-2.0 (D3):

- `lightningcss` and `lightningcss-linux-x64-gnu`: MPL-2.0, through vite/vitest.
- `spdx-license-ids@3.0.24`: CC0-1.0.
- `spdx-exceptions@2.5.0`: CC-BY-3.0.

The two SPDX packages are each dev-only transitive dependencies of the root's `spdx-expression-parse@4.0.0` dev dependency. The licence gate fails closed if a named exception appears in the workspace production dependency inventory or if an unrelated package carries a restricted licence.

## Required third-party notices (R02)

Required third-party notice (CC-BY-3.0): `spdx-exceptions@2.5.0` — author The Linux Foundation; contributor Kyle E. Mitchell <kyle@kemitchell.com>. From the SPDX specification: "Copyright © 2010-2015 Linux Foundation and its Contributors. Licensed under the Creative Commons Attribution License 3.0 Unported. All other rights are expressly reserved." (https://creativecommons.org/licenses/by/3.0/). `spdx-license-ids@3.0.24` — author Shinnosuke Watanabe; licensed CC0-1.0 (public-domain dedication; no attribution required). Both are dev-only transitive dependencies of `spdx-expression-parse@4.0.0` and never enter a published package.

Owner/account hardening is tracked privately.
