# Third-party inventory and provenance

The root `LICENSE` is MIT, copyright 2026 netspan-ltd. The three `@netspan/*` packages are MIT and marked `private: true`; the standards were authored independently. The recorded GitHub repository identity is `netspan-ltd/engineering`. The owned npm scope is `@netspan`, currently empty; all three package names returned E404 and are unpublished. These identities are recorded here; no identity was changed.

The pnpm licence inventory covers 165 distinct third-party dependency NAMES across 169 installed package VERSIONS on linux-x64 (four names — hashery, hookified, ignore, eslint-visitor-keys — resolve to two versions each). The lockfile holds 213 package entries: 17 for the pinned pnpm package manager itself (pnpm plus its @pnpm/exe.* platform variants) and 196 in the project dependency graph, of which 27 are optional platform-specific packages not installed on linux-x64 (darwin/win32/android/freebsd/arm/musl variants plus macOS fsevents). The production dependency closure is EMPTY (zero runtime dependencies). The four owned `@netspan/*` workspace packages (MIT, `private: true`) are first-party and are not part of this third-party inventory. No cross-platform or cross-Node compatibility is claimed beyond linux-x64 / Node 26 (E05 covers that).

| Full tree third-party licence | Packages by distinct name |
| --- | ---: |
| MIT | 131 |
| Apache-2.0 | 14 |
| ISC | 7 |
| BSD-2-Clause | 5 |
| BSD-3-Clause | 2 |
| BlueOak-1.0.0 | 2 |
| CC0-1.0 | 1 |
| CC-BY-3.0 | 1 |
| MPL-2.0 | 2 |

The owner-approved licence policy permits the first six licences for any package. The following named exceptions are development-only, as a licence-policy decision alongside MPL-2.0 (D3):

- `lightningcss` and `lightningcss-linux-x64-gnu`: MPL-2.0, through vite/vitest.
- `spdx-license-ids@3.0.24`: CC0-1.0.
- `spdx-exceptions@2.5.0`: CC-BY-3.0.

The two SPDX packages are each dev-only transitive dependencies of `spdx-expression-parse@4.0.0`: `<pkg> <- spdx-expression-parse@4.0.0 <- netspan-engineering (devDependencies)`. The production closure is empty, so none of these exceptions is bundled or distributed as a production dependency. The gate fails closed if an exception package enters production or an unrelated package carries a restricted licence.

## Required third-party notices (R02)

Required third-party notice (CC-BY-3.0): `spdx-exceptions@2.5.0` — author The Linux Foundation; contributor Kyle E. Mitchell <kyle@kemitchell.com>. From the SPDX specification: "Copyright © 2010-2015 Linux Foundation and its Contributors. Licensed under the Creative Commons Attribution License 3.0 Unported. All other rights are expressly reserved." (https://creativecommons.org/licenses/by/3.0/). `spdx-license-ids@3.0.24` — author Shinnosuke Watanabe; licensed CC0-1.0 (public-domain dedication; no attribution required). Both are dev-only transitive dependencies of `spdx-expression-parse@4.0.0` and never enter a published package.

Owner/account hardening is tracked privately.
