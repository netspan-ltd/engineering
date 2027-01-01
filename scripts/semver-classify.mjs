import { isDeepStrictEqual } from 'node:util';

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function isAdditive(path, after) {
  const [tool, section, subsection, field] = path;
  // API paths use apiSurface / package name / manifest field / entry.
  if (tool === 'apiSurface') {
    return (
      path.length === 4 && subsection === 'exports' && (field === '.' || field.startsWith('./'))
    );
  }
  // A new opt-in profile or explicitly disabled rule adds surface without a new diagnostic.
  if (tool === 'eslint') {
    const newProfile = (section === 'scopes' || section === 'probes') && path.length === 3;
    return newProfile || (section === 'probes' && field === 'rules' && after[0] === 0);
  }
  return path.length === 2 && (tool === 'tsconfig' || (tool === 'prettier' && section === 'astro'));
}

function classifyLeaf(before, after, path) {
  if (before === undefined) return isAdditive(path, after) ? 'minor' : 'major';

  if (
    path.length === 3 &&
    path[0] === 'apiSurface' &&
    path[2] === 'files' &&
    Array.isArray(before) &&
    Array.isArray(after)
  ) {
    const beforeFiles = new Set(before);
    const afterFiles = new Set(after);
    if (afterFiles.size > beforeFiles.size && before.every((file) => afterFiles.has(file))) {
      return 'minor';
    }
  }

  return 'major';
}

function collectChanges(before, after, path, changes) {
  if (isDeepStrictEqual(before, after)) return;

  if (isRecord(before) && isRecord(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    for (const key of keys) {
      collectChanges(
        Object.hasOwn(before, key) ? before[key] : undefined,
        Object.hasOwn(after, key) ? after[key] : undefined,
        [...path, key],
        changes,
      );
    }
    return;
  }

  const level = classifyLeaf(before, after, path);
  changes.push({ path: path.join(' / '), before, after, level });
}

export function classifySemver(baseline, candidate) {
  const changes = [];
  collectChanges(baseline, candidate, [], changes);

  const breaking = changes.filter(({ level }) => level === 'major');
  if (breaking.length) {
    const affected = breaking.map(({ path }) => path).join(', ');
    return {
      level: 'major',
      changes,
      migrationNote: `Review the changed defaults and update affected consumer code or overrides before upgrading. Affected settings include ${affected}.`,
    };
  }
  return { level: changes.length ? 'minor' : 'patch', changes };
}

export function assertNoConfigDrift(baseline, candidate) {
  const { level, changes, migrationNote } = classifySemver(baseline, candidate);
  if (changes.length === 0) return;

  const details = changes.map(
    ({ path, before, after }) => `${path} (${JSON.stringify(before)} → ${JSON.stringify(after)})`,
  );
  throw new Error(
    [
      `Unauthorized effective config drift (${level}).`,
      ...details,
      migrationNote,
      'Review this classified diff before manually changing the baseline.',
    ]
      .filter(Boolean)
      .join('\n'),
  );
}
