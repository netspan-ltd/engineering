import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { checkNpmVersion, resolveNpmCli } from '../../scripts/check-toolchain.mjs';
import { consumerCli } from '../../scripts/consumer-smoke.mjs';
import {
  controlledPnpm,
  packConsumerArtifacts,
  root,
  withConsumerTemp,
} from '../../scripts/lib/consumer-artifacts.mjs';
import {
  exampleSection,
  installConsumer,
  prepareConsumer,
  resolveConsumerLock,
  resolveFreshConsumer,
} from '../../scripts/lib/consumer-install.mjs';
import { assertConsumerClosure, assertRegistrySources } from '../../scripts/lib/consumer-lock.mjs';
import { npmEnvironment, npmRunner } from '../../scripts/lib/consumer-npm.mjs';

const optionalAstroPeers = [
  'astro',
  'eslint-plugin-astro',
  'astro-eslint-parser',
  'eslint-plugin-jsx-a11y-x',
  'prettier-plugin-astro',
];
const pnpmFullInstall = [
  'install',
  '--offline',
  '--ignore-scripts',
  '--ignore-pnpmfile',
  '--no-frozen-lockfile',
];
const pnpmInstall = [...pnpmFullInstall, '--lockfile-only'];
const npmInstall = [
  'install',
  '--package-lock-only',
  '--offline',
  '--ignore-scripts',
  '--strict-peer-deps',
  '--no-audit',
  '--no-fund',
];

function writeManifest(cwd, manifest) {
  writeFileSync(join(cwd, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

function offlineNpm(temp) {
  const cli = resolveNpmCli();
  const env = npmEnvironment(temp);
  const npm = npmRunner(cli);
  checkNpmVersion(npm(['--version'], { cwd: temp, env, encoding: 'utf8' }).trim());
  return { cli, npm, env };
}

function toolEnvironment(temp, env) {
  return {
    ...env,
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
    NODE_DISABLE_COMPILE_CACHE: '1',
    npm_config_cache: join(temp, 'npm-cache'),
  };
}

function nodeEval(cwd, env, source) {
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', source], {
    cwd,
    env,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return result;
}

function checkImports(consumer, env, includeAstro) {
  const exports = consumer.artifacts.flatMap(({ name, manifest }) =>
    Object.entries(manifest.exports)
      .filter(([subpath]) => includeAstro || subpath !== './astro')
      .map(([subpath, target]) => [subpath === '.' ? name : `${name}/${subpath.slice(2)}`, target]),
  );
  const { status, stderr } = nodeEval(
    consumer.cwd,
    env,
    `
    import assert from 'node:assert/strict';
    import { statSync } from 'node:fs';
    for (const [specifier, target] of ${JSON.stringify(exports)}) {
      if (target.endsWith('.json')) {
        const resolved = new URL(import.meta.resolve(specifier));
        assert.ok(statSync(resolved, { throwIfNoEntry: false })?.isFile(), specifier);
      } else if (target.endsWith('.js') || target.endsWith('.mjs')) {
        const config = await import(specifier);
        assert.equal(typeof config.default, 'object', specifier);
      }
    }
  `,
  );
  expect(status, stderr).toBe(0);
}

function expectInstallFailure(install, code, detail) {
  let failure;
  try {
    install();
  } catch (error) {
    failure = error;
  }
  const diagnostic = `${failure?.stdout}\n${failure?.stderr}`;
  expect(failure?.status, diagnostic).toBe(1);
  expect(diagnostic).toContain(code);
  expect(diagnostic).toMatch(detail);
}

function checkBaseConsumer(consumer, env, lock) {
  const { cwd } = consumer;
  checkImports(consumer, env, false);
  const installed = readdirSync(join(cwd, 'node_modules', '.pnpm'));
  for (const peer of optionalAstroPeers) {
    expect(
      Object.keys(lock.packages).some((id) => id.startsWith(`${peer}@`)),
      peer,
    ).toBe(false);
    expect(
      installed.some((id) => id.startsWith(`${peer}@`)),
      peer,
    ).toBe(false);
  }

  for (const [specifier, code, detail] of [
    ['@netspan/eslint-config/unknown', 'ERR_PACKAGE_PATH_NOT_EXPORTED', /\.\/unknown/],
    [
      '@netspan/eslint-config/astro',
      'ERR_MODULE_NOT_FOUND',
      /Cannot find package '(astro-eslint-parser|eslint-plugin-astro)'/,
    ],
  ]) {
    const { status, stderr } = nodeEval(cwd, env, `await import(${JSON.stringify(specifier)});`);
    expect(status, stderr).toBe(1);
    expect(stderr).toContain(code);
    expect(stderr).toMatch(detail);
  }

  const cli = consumerCli(cwd, env);
  const lint = () => cli('eslint', '--format', 'json', 'src/legacy.ts');
  const clean = lint();
  expect(clean.status, `${clean.stdout}\n${clean.stderr}`).toBe(0);
  const path = join(cwd, 'src/legacy.ts');
  const original = readFileSync(path, 'utf8');
  writeFileSync(
    path,
    `${original}\nexport function isLegacy(value: string): boolean {\n  return value == 'legacy';\n}\n`,
  );
  const { status, stdout, stderr } = lint();
  expect(status, `${stdout}\n${stderr}`).toBe(1);
  expect(
    JSON.parse(stdout).flatMap(({ messages }) => messages.map(({ ruleId }) => ruleId)),
  ).toEqual(['eqeqeq']);
}

function writePeerFixture(directory, name, version) {
  const fixture = name.replace('/', '-');
  const cwd = join(directory, fixture);
  mkdirSync(cwd, { recursive: true });
  writeManifest(cwd, { name, version });
  return cwd;
}

function packPeerFixture(pnpm, directory, name, version) {
  const cwd = writePeerFixture(directory, name, version);
  pnpm(['pack', '--pack-destination', directory], cwd);
  const basename = name.replace(/^@/, '').replace('/', '-');
  return join(directory, `${basename}-${version}.tgz`);
}

function checkPnpmPeerConflict(temp, pnpm, consumer) {
  const { cwd } = consumer;
  const manifest = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'));
  const install = (leg, version) => {
    const tarball = packPeerFixture(pnpm, join(temp, leg), 'eslint', version);
    manifest.devDependencies.eslint = `file:${tarball}`;
    writeManifest(cwd, manifest);
    return pnpm(pnpmInstall, cwd);
  };

  // The controlled runner throws on any nonzero exit.
  expect(install('pnpm-compatible-peer', '10.17.0')).not.toContain('ERR_PNPM_PEER_DEP_ISSUES');
  expectInstallFailure(
    () => install('pnpm-conflicting-peer', '9.39.4'),
    'ERR_PNPM_PEER_DEP_ISSUES',
    /unmet peer eslint[\s\S]*Installed:\s*9\.39\.4[\s\S]*\^10\.17\.0[\s\S]*@netspan\/eslint-config/,
  );
}

function checkNpmPeerConflict(temp, npm, env, { filename, manifest }) {
  // Local providers let npm exercise the actual tarball's peer ranges with an empty cache.
  const providers = {
    ...manifest.dependencies,
    eslint: '10.17.0',
    typescript: '6.0.3',
  };
  const devDependencies = Object.fromEntries(
    Object.entries(providers).map(([name, version]) => [
      name,
      `file:${writePeerFixture(temp, name, version)}`,
    ]),
  );
  devDependencies[manifest.name] = `file:../packed/${filename}`;
  const overrides = Object.fromEntries(
    Object.keys(manifest.dependencies).map((name) => [name, `$${name}`]),
  );
  const setup = (name) => {
    const cwd = join(temp, name);
    mkdirSync(cwd);
    writeManifest(cwd, { name, private: true, devDependencies, overrides });
    return () => npm(npmInstall, { cwd, env, encoding: 'utf8' });
  };
  setup('npm-compatible-peer')();
  expectInstallFailure(
    () => {
      writePeerFixture(temp, 'eslint', '9.39.4');
      setup('npm-conflicting-peer')();
    },
    'ERESOLVE',
    /eslint@9\.39\.4/,
  );
}

it(
  'imports the packed subpaths in standalone consumers, with and without Astro peers',
  { timeout: 300_000 },
  () => {
    withConsumerTemp((temp) => {
      const { pnpm, env, offline } = controlledPnpm(temp);
      const artifactsDir = join(temp, 'packed');
      packConsumerArtifacts(artifactsDir, pnpm);

      const base = join(temp, 'node');
      mkdirSync(base);
      const consumer = prepareConsumer(base, undefined, 'node', { artifactsDir });
      const { lock, bytes } = resolveConsumerLock(pnpm, consumer, { offline });
      assertConsumerClosure(lock, consumer.approved, consumer.expected);
      installConsumer(pnpm, consumer, bytes);
      checkBaseConsumer(consumer, toolEnvironment(base, env), lock);
      checkPnpmPeerConflict(base, pnpm, consumer);

      const astro = join(temp, 'astro');
      mkdirSync(astro);
      const astroRunner = offline
        ? { pnpm, env, offline }
        : controlledPnpm(astro, { populate: join(astro, 'store') });
      const astroConsumer = prepareConsumer(astro, undefined, 'astro', { artifactsDir });
      const resolved = resolveFreshConsumer(astroRunner.pnpm, astroConsumer, {
        offline: astroRunner.offline,
      });
      assertRegistrySources(resolved.lock, astroConsumer.expected);
      installConsumer(astroRunner.pnpm, astroConsumer, resolved.bytes, {
        offline: astroRunner.offline,
      });
      checkImports(astroConsumer, toolEnvironment(astro, astroRunner.env), true);

      const { npm, env: npmEnv } = offlineNpm(temp);
      const eslintConfig = consumer.artifacts.find(({ name }) => name === '@netspan/eslint-config');
      checkNpmPeerConflict(temp, npm, npmEnv, eslintConfig);
    });
  },
);

it('requires the runnable README example heading and code fence', () => {
  const relative = 'README.md';
  const readme = readFileSync(join(root, relative), 'utf8');
  const file = 'src/legacy.ts';
  expect(exampleSection(readme, relative, file, 'ts')).toContain('export function platformOr');
  for (const section of [`### \`${file}\``, `### \`${file}\`\n\n\`\`\`ts`]) {
    const changed = readme.replace(section, '');
    expect(changed).not.toBe(readme);
    expect(() => exampleSection(changed, relative, file, 'ts')).toThrow(
      `Missing runnable README.md example for ${file}`,
    );
  }
});

it(
  'enforces the engines of the packed tsconfig in an engine-strict consumer',
  { timeout: 120_000 },
  () => {
    withConsumerTemp((temp) => {
      const { pnpm } = controlledPnpm(temp, { populate: temp });
      const artifacts = packConsumerArtifacts(join(temp, 'packed'), pnpm);
      const { filename, manifest } = artifacts.find(({ name }) => name === '@netspan/tsconfig');
      const createProject = (name) => {
        const cwd = join(temp, name);
        mkdirSync(cwd);
        writeManifest(cwd, {
          name: 'engine-consumer',
          private: true,
          devDependencies: { [manifest.name]: `file:../packed/${filename}` },
        });
        return cwd;
      };
      const install = (node, cwd) =>
        pnpm(
          [...pnpmFullInstall, '--config.engine-strict=true', `--config.node-version=${node}`],
          cwd,
        );

      for (const version of ['22.23.3', '24.15.99', '26.2.99', '23.11.1', '25.0.0', '27.0.0']) {
        const cwd = createProject(`pnpm-${version}`);
        expectInstallFailure(
          () => install(version, cwd),
          'ERR_PNPM_UNSUPPORTED_ENGINE',
          /@netspan\/tsconfig/,
        );
      }
      for (const version of ['22.23.4', '24.16.0', '26.3.0']) {
        const cwd = createProject(`pnpm-${version}`);
        expect(() => install(version, cwd), `Node ${version}`).not.toThrow();
      }

      const { cli: npmCli, npm, env } = offlineNpm(temp);
      const npmArgs = [...npmInstall, '--engine-strict'];
      npm(npmArgs, { cwd: createProject('supported-npm'), env, encoding: 'utf8' });
      // npm's real EBADENGINE rejection only runs when a hosted below-floor matrix leg
      // provides its Node binary. npm checks the running Node and has no equivalent to
      // pnpm's --config.node-version. The offline engines-contract.test.mjs covers the range.
      const belowNode = process.env.NETSPAN_CONSUMER_BELOW_NODE;
      if (belowNode) {
        const cwd = createProject('below-npm');
        expectInstallFailure(
          () => execFileSync(belowNode, [npmCli, ...npmArgs], { cwd, env, encoding: 'utf8' }),
          'EBADENGINE',
          /@netspan\/tsconfig/,
        );
      }
    });
  },
);
