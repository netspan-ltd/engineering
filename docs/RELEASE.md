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
