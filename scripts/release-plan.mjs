// Input: { tag, taggedCommit, mainCommits: [commit], existingTags?: { [tag]: commit },
// packageVersions: { [name]: version }, artifacts: [{ name, version, integrity }],
// distTag?: 'latest' by default, registry: { [name]: { versions: { [version]: integrity },
// distTags: { [distTag]: version } } }, currentRegistry?: a newer snapshot of the same shape }.
// Tags use vX.Y.Z, with a prerelease suffix allowed on non-latest dist-tags.
// The target dist-tag defines the current version for downgrade checks. A newer snapshot, when
// supplied, checks the planned dist-tags for staleness. Apply must also compare expectedVersion
// at each promotion (null means the dist-tag was absent). Refusals are returned as { code }.

import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import semver from 'semver';

function matchesReleaseVersion(candidate, version) {
  const canonical = semver.valid(candidate);
  return canonical !== null && canonical === candidate && semver.eq(canonical, version);
}

export function planRelease({
  tag,
  taggedCommit,
  mainCommits,
  existingTags = {},
  packageVersions,
  artifacts,
  distTag = 'latest',
  registry,
  currentRegistry = registry,
}) {
  const version = semver.valid(tag);
  if (version === null || tag !== `v${version}`) return { code: 'E_TAG_FORMAT' };

  const names = Object.keys(packageVersions).sort();
  const byName = new Map(artifacts.map((artifact) => [artifact.name, artifact]));
  if (names.length === 0 || byName.size !== names.length || artifacts.length !== names.length) {
    return { code: 'E_TAG_VERSION_MISMATCH' };
  }
  for (const name of names) {
    if (
      !matchesReleaseVersion(packageVersions[name], version) ||
      !matchesReleaseVersion(byName.get(name)?.version, version)
    ) {
      return { code: 'E_TAG_VERSION_MISMATCH' };
    }
  }
  if (!mainCommits.includes(taggedCommit)) return { code: 'E_ANCESTRY' };
  if (Object.hasOwn(existingTags, tag) && existingTags[tag] !== taggedCommit) {
    return { code: 'E_TAG_REUSED' };
  }
  if (distTag === 'latest' && semver.prerelease(version)) return { code: 'E_PRERELEASE_LATEST' };

  const uploads = [];
  const promotions = [];
  const releaseArtifacts = [];
  for (const name of names) {
    const entry = registry[name];
    const expectedVersion = entry?.distTags[distTag] ?? null;
    const observedVersion = currentRegistry[name]?.distTags[distTag] ?? null;
    if (expectedVersion !== observedVersion) return { code: 'E_CONCURRENT_CHANGE' };
    if (expectedVersion !== null && semver.lt(version, expectedVersion)) {
      return { code: 'E_DOWNGRADE' };
    }

    const { integrity } = byName.get(name);
    const installedIntegrity = entry?.versions[version];
    if (!integrity || (installedIntegrity !== undefined && installedIntegrity !== integrity)) {
      return { code: 'E_INTEGRITY_MISMATCH' };
    }
    const artifact = { name, version, integrity };
    releaseArtifacts.push(artifact);
    if (installedIntegrity === undefined) uploads.push({ type: 'publish', ...artifact });
    // A dist-tag points to an exact registry key, even when two versions have equal precedence.
    if (expectedVersion !== version) {
      promotions.push({ type: 'promote', ...artifact, distTag, expectedVersion });
    }
  }

  // The snapshot already verifies artifacts present at planning time. Verify the whole release
  // after any new uploads, before moving dist-tags.
  if (uploads.length > 0) {
    return [...uploads, { type: 'verify', artifacts: releaseArtifacts }, ...promotions];
  }
  return promotions;
}

export function runCli(inputPath) {
  try {
    const result = planRelease(JSON.parse(readFileSync(inputPath, 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    return Array.isArray(result) ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = runCli(process.argv[2]);
}
