import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { checkLicences, collectLicences } from '../../scripts/check-security.mjs';
import {
  assertPackedManifest,
  controlledPnpm,
  packageFilenames,
  packConsumerArtifacts,
  root,
  sha256,
  withConsumerTemp,
} from '../../scripts/lib/consumer-artifacts.mjs';

it('packs the approved files and manifests with identical SHA-256 digests on both runs', () => {
  withConsumerTemp((temp) => {
    // Use an isolated config without seeding the consumer-install depot for a pack-only test.
    const { pnpm } = controlledPnpm(temp, { populate: temp });
    const offlinePnpm = (args, cwd) => pnpm(['--offline', ...args], cwd);

    // The pack helper reads both output directories through readConsumerArtifacts.
    const first = packConsumerArtifacts(join(temp, 'first'), offlinePnpm);
    const second = packConsumerArtifacts(join(temp, 'second'), offlinePnpm);
    const filenames = packageFilenames();
    expect(Object.keys(filenames)).toHaveLength(3);
    const hashes = (artifacts) =>
      Object.fromEntries(artifacts.map(({ name, bytes }) => [name, sha256(bytes)]));
    const firstHashes = hashes(first);

    const workspaceLicence = readFileSync(join(root, 'LICENSE'));
    for (const artifact of first) {
      expect(artifact.filename).toBe(filenames[artifact.name]);
      assertPackedManifest(artifact, artifact.manifest);
      const licence = execFileSync('tar', ['-xOzf', '-', 'package/LICENSE'], {
        input: artifact.bytes,
      });
      expect(licence, `${artifact.name} embedded LICENSE`).toEqual(workspaceLicence);
    }
    expect(Object.keys(firstHashes).sort()).toEqual(Object.keys(filenames).sort());
    expect(hashes(second)).toEqual(firstHashes);
  });
});

it('prints the SHA-256 digests of the packed tarballs and rejects extra or unknown flags', () => {
  withConsumerTemp((temp) => {
    const { pnpm, env } = controlledPnpm(temp, { populate: temp });
    const directory = join(temp, 'packed');
    const artifacts = packConsumerArtifacts(directory, (args, cwd) =>
      pnpm(['--offline', ...args], cwd),
    );
    const expected = Object.fromEntries(artifacts.map(({ name, bytes }) => [name, sha256(bytes)]));
    const script = join(root, 'scripts/pack-manifest.mjs');
    const args = [script, '--artifacts', directory];
    const options = {
      encoding: 'utf8',
      env: {
        ...env,
        TMPDIR: temp,
        TEMP: temp,
        TMP: temp,
        NODE_DISABLE_COMPILE_CACHE: '1',
        npm_config_cache: join(temp, 'npm-cache'),
      },
    };

    const stdout = execFileSync(process.execPath, args, options);
    expect(JSON.parse(stdout)).toEqual(expected);
    const invalid = spawnSync(process.execPath, [...args, '--bogus'], options);
    expect(invalid.status).toBeGreaterThan(0);
    const unknown = spawnSync(process.execPath, [script, '--bogus', directory], options);
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toMatch(/^Usage:/);
  });
});

it('accepts the installed production licence closure', () => {
  withConsumerTemp((temp) => {
    const { pnpm } = controlledPnpm(temp, { populate: temp });
    const licences = collectLicences((args) => JSON.parse(pnpm(['--offline', ...args], root)));
    expect(licences.prod.length).toBeGreaterThan(0);
    expect(checkLicences(licences)).toEqual({ ok: true, failures: [] });
  });
});
