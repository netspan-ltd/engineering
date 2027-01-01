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

## Staged publication and promotion

npm assigns a dist-tag at publication time, defaulting to `latest` unless `--tag` is supplied.
The release simulation stages `publish` effects and uses separate `promote` effects to move
`latest` only after all three packages have been published and verified. E06 must use `--tag`
to publish each version under a staging tag other than `latest`. Once all three versions pass
verification, use npm's `dist-tag add` operation to assign `latest` to each verified version.

E06 must re-verify against the real registry that a first publication defaults to `latest` and
that npm refuses to republish an existing version. If a package must already exist before its
trusted publisher can be configured, the owner must do a one-time bootstrap publish in E06.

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
