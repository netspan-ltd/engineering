# Release packaging

`pnpm pack` is the sole canonical release-packaging mechanism for the three Netspan configuration
packages. The packaging gate runs the verified pnpm twice in separate output directories and
requires identical SHA-256 digests for each package. The packages remain private at version
`0.0.0`.

## Distribution contents

The allowlist for each tarball is `package.json`, `LICENSE` from the workspace root, and every entry
in the package's `files` array. The consumer artifact harness compares the actual tar member set
with this allowlist and validates the embedded manifest against the approved package contract and
the source manifest. It checks package identity, exported files, and the absence of `workspace:*`
specifiers.

The packaging suite scans the contents of every tar member with the repository's secret patterns.
Missing or empty patterns fail closed. The licence gate checks the installed production dependency
closure against the production allowlist and rejects development-only exceptions in that closure.
Both packaging suites run offline.

## Retained artifacts and publication

Run `node scripts/pack-manifest.mjs --artifacts <dir>` against the retained tarballs. The helper
checks the packed file set and embedded manifest for each tarball and prints a JSON object mapping
each full package name to its SHA-256 digest. Compare the emitted digests with the accepted digests
to verify the tarball contents. This manifest identifies the publish input. The eventual publication
workflow consumes the exact `pnpm pack` tarball bytes accepted by the gate, verifies their digests
before publishing, and does not repack/regenerate them.

Both npm and pnpm are supported for consumer installs. They install the same verified tarball
bytes produced by `pnpm pack`. `npm pack` is rejected by the gate and is outside the publication
workflow. In this repository, on Linux x64 with npm 11.21.3 and pnpm 12.31.0, `npm pack` omitted the
workspace-root `LICENSE` and produced different SHA-256 digests for the same package sources.
A later release-process guide ([`docs/RELEASE.md`](RELEASE.md)) will record the same distinction
between consumer installation and release packaging.
