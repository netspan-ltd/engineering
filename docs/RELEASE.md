# Release planning

This document records prerequisites for E06; the release workflow is deferred to E06.
No publication, no `id-token` permission, and no trusted-publisher configuration happen in this phase.
Changesets is used for versioning only, and the packages remain private.

## Future OIDC trusted publishing prerequisites

- Use npm 11.5.1 or later and Node.js 22.14.0 or later.
- For dist-tag operations over OIDC, use npm 11.21.0 or later and enable “Allow npm dist-tag”; npm 11.21.3 qualifies.
- Grant `id-token: write` to the publish job only.
- Use GitHub-hosted runners only.
- The trusted-publisher configuration names the repository and workflow, with an optional environment.
- A trusted-publisher configuration expires if it does not publish within two days; configure it immediately before E06.
- Provenance is automatic for a public package from a public repository published via OIDC.
- ASSUMED: the package likely must already exist before its trusted publisher can be configured; verify this during E06 planning.

## Release artifacts

The publication workflow must verify the retained tarball digests against the accepted digests
before publishing the exact `pnpm pack` tarball files accepted by the gate. It must never repack
or regenerate those tarballs or publish from a package directory.

Both npm and pnpm are supported for consumer installs and install the same verified tarball bytes.
`pnpm pack` is the canonical release-packaging mechanism. The gate rejects `npm pack`, which is
outside the publication workflow. See [release packaging](packaging.md).

## Compatibility gate

E05 acceptance and every release require a successful run of the full
[compatibility matrix](../.github/workflows/compatibility.yml). The fast, path-filtered PR check
provides pull-request feedback and is not a required GitHub branch check. See
[compatibility targets](COMPATIBILITY.md).
