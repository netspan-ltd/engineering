import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { checkNpmVersion, resolveNpmCli } from '../../scripts/check-toolchain.mjs';
import { runAstroExample, runExample } from '../../scripts/consumer-smoke.mjs';
import {
  controlledPnpm,
  packConsumerArtifacts,
  sha256,
  withConsumerTemp,
} from '../../scripts/lib/consumer-artifacts.mjs';
import { prepareConsumer } from '../../scripts/lib/consumer-install.mjs';
import {
  assertNpmConsumerClosure,
  installConsumerNpm,
  npmEnvironment,
  npmRunner,
} from '../../scripts/lib/consumer-npm.mjs';

function withNpmConsumers(action) {
  withConsumerTemp((temp) => {
    const artifactsDir = join(temp, 'packed');
    const { pnpm } = controlledPnpm(temp, { populate: temp });
    const packed = packConsumerArtifacts(artifactsDir, pnpm);
    const artifactDigests = Object.fromEntries(
      packed.map(({ filename, bytes }) => [filename, sha256(bytes)]),
    );

    for (const [scenario, run] of [
      ['node', runExample],
      ['astro', runAstroExample],
    ]) {
      const project = join(temp, scenario);
      mkdirSync(project);
      const consumer = prepareConsumer(project, undefined, scenario, {
        artifactsDir,
        artifactDigests,
      });
      action({ scenario, project, consumer, run });
    }
  });
}

function checkClosureControls(lock, consumer) {
  const manifest = JSON.parse(readFileSync(join(consumer.cwd, 'package.json'), 'utf8'));
  const path = 'node_modules/globals';
  const entry = lock.packages[path];
  for (const [change, signal] of [
    [
      { version: '99.0.0', resolved: 'https://registry.npmjs.org/globals/-/globals-99.0.0.tgz' },
      /Unknown external resolution globals@99\.0\.0/,
    ],
    [{ integrity: `sha512-${'A'.repeat(86)}==` }, /Integrity mismatch for globals@/],
    [
      { resolved: 'https://example.invalid/globals.tgz' },
      /Unexpected resolution source for globals@/,
    ],
  ]) {
    const changed = { ...lock, packages: { ...lock.packages, [path]: { ...entry, ...change } } };
    expect(() => assertNpmConsumerClosure(changed, consumer, manifest)).toThrow(signal);
  }
}

it.skipIf(process.env.NETSPAN_CONSUMER_NETWORK !== '1')(
  'plain npm consumer installs and runs the documented Node and Astro examples',
  { timeout: 300_000 },
  () => {
    const npm = npmRunner(resolveNpmCli());
    withNpmConsumers(({ project, consumer, run }) => {
      const env = npmEnvironment(project);
      const options = { cwd: consumer.cwd, env, encoding: 'utf8' };
      checkNpmVersion(npm(['--version'], options).trim());
      npm(['install', '--ignore-scripts', '--no-audit', '--no-fund'], options);
      run(consumer.cwd, env);
    });
  },
);

it.skipIf(process.env.NETSPAN_CONSUMER_NETWORK !== '1')(
  'closure-validated npm consumer installs and runs the documented Node and Astro examples',
  { timeout: 300_000 },
  () => {
    withNpmConsumers(({ scenario, project, consumer, run }) => {
      const { env, lock } = installConsumerNpm(project, consumer);
      if (scenario === 'node') checkClosureControls(lock, consumer);
      run(consumer.cwd, env);
    });
  },
);
