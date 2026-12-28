import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const req = createRequire(import.meta.url);
const cliReq = createRequire(req.resolve('@changesets/cli'));
const { readConfig } = cliReq('@changesets/config');
const { getPackages } = cliReq('@manypkg/get-packages');
const packageNames = ['eslint-config', 'prettier-config', 'tsconfig'];
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

function filesUnder(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(file) : entry.isFile() ? [file] : [];
  });
}

it('validates the installed Changesets schema and versioning configuration', async () => {
  const packages = await getPackages(repoRoot);
  const { config } = await readConfig(repoRoot, packages);
  expect(config.commit).toBe(false);
  expect(config.privatePackages.tag).toBe(false);
  expect(config.fixed).toHaveLength(1);
  expect([...config.fixed[0]].sort()).toEqual(
    packageNames.map((name) => `@netspan/${name}`).sort(),
  );
});

it('keeps every leg of the no-publish combination in place', () => {
  // These legs together prevent publication; Changesets itself can publish when wired up.
  const manifest = readJson(join(repoRoot, 'package.json'));
  for (const script of Object.values(manifest.scripts ?? {})) {
    expect(script).not.toContain('changeset publish');
    expect(script).not.toContain('npm publish');
  }
  for (const file of filesUnder(join(repoRoot, '.github'))) {
    expect(readFileSync(file, 'utf8')).not.toContain('changesets/action');
  }
  for (const name of packageNames) {
    expect(readJson(join(repoRoot, 'packages', name, 'package.json')).private).toBe(true);
  }
});
