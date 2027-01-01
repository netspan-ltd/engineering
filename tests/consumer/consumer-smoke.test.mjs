import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  assertTypescriptFloorIntegrity,
  ensureYaml,
  npmEnvironment,
  provisionNpm,
  resolveYamlPin,
  verifyNpmConsumer,
  verifyNpmTarball,
  verifyPnpmConsumer,
} from '../../scripts/consumer-smoke.mjs';
import {
  controlledPnpm,
  packConsumerArtifacts,
  root,
  sha256,
} from '../../scripts/lib/consumer-artifacts.mjs';
import { approvedConsumerLock } from '../../scripts/lib/consumer-lock.mjs';

const readRootFile = (name) => readFileSync(join(root, name), 'utf8');
const toolchainLock = JSON.parse(readRootFile('toolchain.lock.json'));

function smoke(args, digests, timeout = 120_000, extraEnv = {}, checkout = root) {
  const { error, status, stdout, stderr } = spawnSync(
    process.execPath,
    [join(checkout, 'scripts/consumer-smoke.mjs'), ...args],
    {
      cwd: checkout,
      encoding: 'utf8',
      env: {
        ...process.env,
        ...extraEnv,
        NETSPAN_CONSUMER_ARTIFACT_DIGESTS: JSON.stringify(digests ?? {}),
      },
      timeout,
    },
  );
  if (error) throw error;
  return { status, stdout, stderr };
}

describe('consumer smoke with retained tarballs', () => {
  let temp;
  let directory;
  let digests;

  beforeAll(() => {
    temp = mkdtempSync(join(tmpdir(), 'netspan-smoke-test-'));
    directory = join(temp, 'tarballs');
    const { pnpm } = controlledPnpm(temp, { populate: temp });
    const artifacts = packConsumerArtifacts(directory, pnpm);
    digests = Object.fromEntries(artifacts.map(({ filename, bytes }) => [filename, sha256(bytes)]));
  });

  afterAll(() => {
    if (temp) rmSync(temp, { recursive: true, force: true });
  });

  it('installs the tarballs with pnpm and runs the README example', { timeout: 120_000 }, () => {
    const { status, stdout, stderr } = smoke(
      ['--artifacts', directory, '--pm', 'pnpm', '--example', 'node'],
      digests,
    );
    expect(status, `${stdout}\n${stderr}`).toBe(0);
    expect(stdout).toContain('README Node example passed with pnpm.');
  });

  it('runs the README Node example with an empty TypeScript override', { timeout: 120_000 }, () => {
    const { status, stdout, stderr } = smoke(
      ['--artifacts', directory, '--pm', 'pnpm', '--example', 'node'],
      digests,
      120_000,
      { NETSPAN_CONSUMER_TYPESCRIPT: '' },
    );
    expect(status, `${stdout}\n${stderr}`).toBe(0);
    expect(stdout).toContain('README Node example passed with pnpm.');
  });

  it.skipIf(process.env.NETSPAN_CONSUMER_NETWORK !== '1')(
    'installs the tarballs with pnpm and runs the README example at the TypeScript floor',
    { timeout: 300_000 },
    () => {
      const { status, stdout, stderr } = smoke(
        ['--pm', 'pnpm', '--example', 'node', '--artifacts', directory],
        digests,
        300_000,
        { NETSPAN_CONSUMER_TYPESCRIPT: '5.9.3' },
      );
      expect(status, `${stdout}\n${stderr}`).toBe(0);
      expect(stdout).toContain('installed typescript@5.9.3');
      expect(stdout).toContain('README Node example passed with pnpm.');
    },
  );

  it.skipIf(process.env.NETSPAN_CONSUMER_NETWORK !== '1')(
    'installs the tarballs with npm and runs the README example',
    { timeout: 120_000 },
    () => {
      const { status, stdout, stderr } = smoke(
        ['--pm', 'npm', '--artifacts', directory, '--example', 'node'],
        digests,
      );
      expect(status, `${stdout}\n${stderr}`).toBe(0);
      expect(stdout).toContain('README Node example passed with npm.');
    },
  );

  it.skipIf(process.env.NETSPAN_CONSUMER_NETWORK !== '1')(
    'installs the tarballs with npm and runs the README example at the TypeScript floor',
    { timeout: 300_000 },
    () => {
      const { status, stdout, stderr } = smoke(
        ['--pm', 'npm', '--example', 'node', '--artifacts', directory],
        digests,
        300_000,
        { NETSPAN_CONSUMER_TYPESCRIPT: '5.9.3' },
      );
      expect(status, `${stdout}\n${stderr}`).toBe(0);
      expect(stdout).toContain('installed typescript@5.9.3');
      expect(stdout).toContain('README Node example passed with npm.');
    },
  );

  it.skipIf(process.env.NETSPAN_CONSUMER_NETWORK !== '1')(
    'rejects a tampered TypeScript floor integrity in the npm smoke CLI',
    { timeout: 300_000 },
    () => {
      const checkout = join(temp, 'tampered-floor');
      mkdirSync(checkout);
      for (const file of [
        '.nvmrc',
        'README.md',
        'packages',
        'pnpm-lock.yaml',
        'pnpm-workspace.yaml',
        'scripts',
      ]) {
        cpSync(join(root, file), join(checkout, file), { recursive: true });
      }
      cpSync(join(root, 'node_modules/yaml'), join(checkout, 'node_modules/yaml'), {
        recursive: true,
        dereference: true,
      });
      const tamperedLock = structuredClone(toolchainLock);
      tamperedLock.typescriptFloorIntegrity['5.9.3'] = `sha512-${'A'.repeat(86)}==`;
      writeFileSync(join(checkout, 'toolchain.lock.json'), JSON.stringify(tamperedLock));

      const { status, stderr } = smoke(
        ['--pm', 'npm', '--example', 'node', '--artifacts', directory],
        digests,
        300_000,
        { NETSPAN_CONSUMER_TYPESCRIPT: '5.9.3' },
        checkout,
      );
      expect(status).toBe(1);
      expect(stderr).toContain('typescript floor integrity mismatch');
    },
  );

  it.skipIf(
    process.env.NETSPAN_CONSUMER_NETWORK !== '1' &&
      process.env.NETSPAN_CONSUMER_PROVISION_DIR === undefined,
  )('installs the tarballs with pnpm and runs both examples', { timeout: 300_000 }, () => {
    const { status, stdout, stderr } = smoke(
      ['--artifacts', directory, '--pm', 'pnpm', '--example', 'both'],
      digests,
      300_000,
    );
    expect(status, `${stdout}\n${stderr}`).toBe(0);
    expect(stdout).toContain('README Node example passed with pnpm.');
    expect(stdout).toContain('docs/astro.md Astro example passed with pnpm.');
  });

  it.skipIf(process.env.NETSPAN_CONSUMER_NETWORK !== '1')(
    'installs the tarballs with npm and runs both examples',
    { timeout: 300_000 },
    () => {
      const { status, stdout, stderr } = smoke(
        ['--artifacts', directory, '--pm', 'npm', '--example', 'both'],
        digests,
        300_000,
      );
      expect(status, `${stdout}\n${stderr}`).toBe(0);
      expect(stdout).toContain('README Node example passed with npm.');
      expect(stdout).toContain('docs/astro.md Astro example passed with npm.');
    },
  );

  it('rejects a changed tarball byte before installation', () => {
    const tampered = join(temp, 'tampered');
    cpSync(directory, tampered, { recursive: true });
    const [filename] = Object.keys(digests);
    const path = join(tampered, filename);
    const bytes = readFileSync(path);
    // Change the gzip modification time byte while leaving the archive readable.
    bytes[4] ^= 1;
    writeFileSync(path, bytes);

    const { status, stderr } = smoke(['--artifacts', tampered, '--pm', 'pnpm'], digests);
    expect(status).toBe(1);
    expect(stderr).toContain(`digest mismatch for ${filename}`);
  });
});

it('rejects a malformed TypeScript override', () => {
  const { status, stderr } = smoke(
    ['--artifacts', root, '--pm', 'pnpm', '--example', 'node'],
    undefined,
    5_000,
    { NETSPAN_CONSUMER_TYPESCRIPT: 'not-a-version' },
  );
  expect(status).toBe(1);
  expect(stderr).toContain('Invalid NETSPAN_CONSUMER_TYPESCRIPT');
});

it('rejects a running Node version that differs from NETSPAN_CONSUMER_NODE', () => {
  const expectedNode = '20.0.0';
  const { status, stderr } = smoke(['--artifacts', root, '--pm', 'pnpm'], undefined, 5_000, {
    NETSPAN_CONSUMER_NODE: expectedNode,
  });
  expect(status).toBe(1);
  expect(stderr).toContain(
    `Node version mismatch: expected v${expectedNode}, got ${process.version}`,
  );
});

it('verifies the npm tarball integrity and rejects a changed byte', () => {
  const bytes = Buffer.from('npm tarball fixture');
  const expected = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
  expect(() => verifyNpmTarball(bytes, expected, '11.21.3')).not.toThrow();
  bytes[0] ^= 1;
  expect(() => verifyNpmTarball(bytes, expected, '11.21.3')).toThrow(
    /npm tarball integrity mismatch/,
  );
});

it.each([
  ['pnpm', (integrity) => ({ 'typescript@5.9.3': { resolution: { integrity } } })],
  ['npm', (integrity) => ({ 'node_modules/typescript': { integrity } })],
])('checks the TypeScript floor integrity in the %s lock', (pm, packages) => {
  const version = '5.9.3';
  const expected = toolchainLock.typescriptFloorIntegrity[version];
  expect(() =>
    assertTypescriptFloorIntegrity({ packages: packages(expected) }, version, pm),
  ).not.toThrow();
  expect(() =>
    assertTypescriptFloorIntegrity({ packages: packages('wrong-integrity') }, version, pm),
  ).toThrow(/floor integrity mismatch/);
  expect(() => assertTypescriptFloorIntegrity({ packages: {} }, version, pm)).toThrow(
    /floor integrity mismatch/,
  );
});

it('rejects a TypeScript floor version with no recorded integrity', () => {
  expect(() => assertTypescriptFloorIntegrity({ packages: {} }, '0.0.0')).toThrow(
    /no recorded floor integrity for typescript@0\.0\.0/,
  );
});

describe('consumer smoke verification call sites', () => {
  let temp;
  let consumer;

  beforeEach(() => {
    temp = mkdtempSync(join(tmpdir(), 'netspan-smoke-check-'));
    consumer = {
      cwd: temp,
      lockPath: join(temp, 'pnpm-lock.yaml'),
      expected: { locals: {} },
    };
  });

  afterEach(() => {
    rmSync(temp, { recursive: true, force: true });
  });

  function createPnpmForLock(packages) {
    return () => ({
      pnpm(args) {
        if (args[0] === '--version') return toolchainLock.pnpm;
        if (args.includes('--lockfile-only')) {
          writeFileSync(consumer.lockPath, JSON.stringify({ packages }));
        }
      },
      env: {},
      offline: false,
    });
  }

  it('rejects tampered YAML bytes during bootstrap', async () => {
    const tarball = join(temp, 'yaml.tgz');
    writeFileSync(tarball, 'tampered YAML bytes');
    await expect(
      ensureYaml(temp, {
        pack: () => tarball,
        loadYaml: async () => {
          throw Object.assign(new Error('yaml missing'), { code: 'ERR_MODULE_NOT_FOUND' });
        },
      }),
    ).rejects.toThrow(`npm tarball integrity mismatch for yaml@${toolchainLock.yaml}`);
  });

  it('rejects a tampered npm tarball pin during provisioning', () => {
    const tarball = join(temp, 'npm.tgz');
    writeFileSync(tarball, 'npm tarball fixture');
    const tamperedLock = structuredClone(toolchainLock);
    tamperedLock.npmTarballIntegrity[tamperedLock.npm] = `sha512-${'A'.repeat(86)}==`;

    expect(() =>
      provisionNpm(temp, tamperedLock, {
        pack: () => tarball,
        createNpm: () => () => '0.0.0',
      }),
    ).toThrow(`npm tarball integrity mismatch for ${tamperedLock.npm}`);
  });

  it('rejects a non-registry source on a fresh pnpm resolve without a TypeScript override', async () => {
    const id = `yaml@${toolchainLock.yaml}`;
    const createPnpm = createPnpmForLock({
      [id]: {
        resolution: {
          integrity: toolchainLock.yamlTarballIntegrity[toolchainLock.yaml],
          tarball: `https://example.invalid/yaml-${toolchainLock.yaml}.tgz`,
        },
      },
    });

    await expect(
      verifyPnpmConsumer({ temp, consumer, scenario: 'astro' }, { createPnpm }),
    ).rejects.toThrow(`Unexpected resolution source for ${id}`);
  });

  it.each(['pnpm', 'npm'])(
    'rejects wrong TypeScript floor integrity in the %s consumer flow',
    async (pm) => {
      const typescriptVersion = '5.9.3';
      const integrity = `sha512-${'A'.repeat(86)}==`;
      const installed = join(temp, 'node_modules/typescript');
      mkdirSync(installed, { recursive: true });
      writeFileSync(
        join(installed, 'package.json'),
        JSON.stringify({ version: typescriptVersion }),
      );
      const options = { temp, consumer, scenario: 'node', typescriptVersion };

      if (pm === 'pnpm') {
        const createPnpm = createPnpmForLock({ 'typescript@5.9.3': { resolution: { integrity } } });
        await expect(verifyPnpmConsumer(options, { createPnpm })).rejects.toThrow(
          'typescript floor integrity mismatch',
        );
      } else {
        const createNpm = () => (args) => {
          if (args[0] === '--version') return toolchainLock.npm;
          writeFileSync(
            join(temp, 'package-lock.json'),
            JSON.stringify({ packages: { 'node_modules/typescript': { integrity } } }),
          );
        };
        expect(() => verifyNpmConsumer(options, { createNpm })).toThrow(
          'typescript floor integrity mismatch',
        );
      }
    },
  );

  it('sets TMPDIR and disables the Node compile cache in the npm child environment', () => {
    const env = npmEnvironment(temp);
    expect(env.TMPDIR).toBe(temp);
    expect(env.NODE_DISABLE_COMPILE_CACHE).toBe('1');
  });
});

it('resolves the pinned yaml version and tarball integrity', () => {
  const lock = { yaml: '2.9.0', yamlTarballIntegrity: { '2.9.0': 'sha512-yaml' } };
  expect(resolveYamlPin(lock)).toEqual({ version: '2.9.0', integrity: 'sha512-yaml' });
});

it('rejects a missing yaml version pin', () => {
  expect(() => resolveYamlPin({})).toThrow('toolchain.lock.json: missing yaml version pin');
});

it.each([{ yaml: '2.9.0' }, { yaml: '2.9.0', yamlTarballIntegrity: {} }])(
  'rejects a missing yaml tarball integrity pin',
  (lock) => {
    expect(() => resolveYamlPin(lock)).toThrow(
      'toolchain.lock.json: missing yaml tarball integrity for yaml@2.9.0',
    );
  },
);

it('keeps the consumer supply-chain pins in sync with the workspace', () => {
  const manifest = JSON.parse(readRootFile('package.json'));
  const workspaceLock = approvedConsumerLock();
  const yaml = workspaceLock.importers['.'].devDependencies.yaml;
  expect(yaml.specifier).toBe(manifest.devDependencies.yaml);
  expect(toolchainLock.yaml).toBe(yaml.version);
  expect(toolchainLock.yamlTarballIntegrity[yaml.version]).toBe(
    workspaceLock.packages[`yaml@${yaml.version}`].resolution.integrity,
  );
  expect(toolchainLock.typescriptFloorIntegrity['5.9.3']).toBe(
    'sha512-jl1vZzPDinLr9eUt3J/t7V6FgNEw9QjvBPdysz9KfQDD41fQrC2Y4vKQdiaUpFT4bXlb1RHhLpp8wtm6M5TgSw==',
  );
});

it.each([
  { args: ['--pm', 'pnpm'], problem: 'missing --artifacts' },
  { args: ['--artifacts', 'tarballs'], problem: 'missing --pm' },
  { args: ['--artifacts', 'tarballs', '--pm'], problem: 'missing package manager value' },
  { args: ['--pm', 'pnpm', '--artifacts'], problem: 'missing artifacts directory value' },
  { args: ['--artifacts', 'tarballs', '--pm', 'yarn'], problem: 'unknown package manager' },
  { args: ['--artifact', 'tarballs', '--pm', 'pnpm'], problem: 'unknown option' },
  { args: ['--artifacts', root, '--pm', 'pnpm', '--example', 'xyz'], problem: 'unknown example' },
  {
    args: ['--artifacts', join(root, 'package.json'), '--pm', 'pnpm'],
    problem: 'non-directory artifacts path',
  },
])('reports a usage error for $problem', ({ args }) => {
  const { status, stderr } = smoke(args);
  expect(status).toBe(1);
  expect(stderr).toContain('Usage:');
});
