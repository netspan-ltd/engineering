import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

const root = fileURLToPath(new URL('../../', import.meta.url));
const operations = [
  'verify:toolchain',
  'typecheck',
  'lint',
  'format:check',
  'test',
  'test:coverage',
  'verify:install-policy',
  'check:security:local',
];

const controls = {
  clean: null,
  type: {
    operation: 'typecheck',
    diagnostic: /verify-local-type\.ts.*TS2322/,
    file: 'types/verify-local-type.ts',
    create: 'export const relayTypeControl: string = 1;\n',
  },
  lint: {
    operation: 'lint',
    diagnostic: /verify-local-lint\.mjs[\s\S]*?no-debugger/,
    file: 'scripts/verify-local-lint.mjs',
    create: 'debugger;\n',
  },
  format: {
    operation: 'format:check',
    diagnostic: /scripts\/verify-local-format\.mjs/,
    file: 'scripts/verify-local-format.mjs',
    create: 'export const relayFormatControl={value:1};\n',
  },
  test: {
    operation: 'test',
    diagnostic: /AssertionError: expected 'actual' to be 'expected'/,
    file: 'tests/contract/verify-local-probe.test.mjs',
    create: [
      "import { expect, it } from 'vitest';",
      '',
      "it('detects a failing local verification test', () => {",
      "  expect('actual').toBe('expected');",
      '});',
      '',
    ].join('\n'),
  },
  licence: {
    operation: 'check:security:local',
    diagnostic: /prettier.*GPL-3\.0/,
    file: 'node_modules/prettier/package.json',
    replace: (text) => `${JSON.stringify({ ...JSON.parse(text), license: 'GPL-3.0' }, null, 2)}\n`,
  },
  secret: {
    operation: 'check:security:local',
    diagnostic: /LICENSE:\d+ rule=\d+/,
    file: 'LICENSE',
    replace: (text) => `${text}\n${'npm_' + 'A'.repeat(36)}\n`,
  },
  toolchain: {
    operation: 'verify:toolchain',
    diagnostic: /npm version mismatch/,
    file: 'toolchain.lock.json',
    replace: (text) => `${JSON.stringify({ ...JSON.parse(text), npm: '0.0.0' }, null, 2)}\n`,
  },
};

function withDefect(control, run) {
  if (!control) return run();
  const path = join(root, control.file);
  if (control.create) {
    writeFileSync(path, control.create, { flag: 'wx' });
    try {
      return run();
    } finally {
      rmSync(path);
    }
  }

  // Replace the directory entry so a dependency hardlinked to the store stays intact.
  const target = realpathSync(path);
  const replacement = control.replace(readFileSync(target, 'utf8'));
  const temporary = mkdtempSync(join(dirname(target), '.verify-local-'));
  const backup = join(temporary, 'original');
  try {
    renameSync(target, backup);
    try {
      writeFileSync(target, replacement, { flag: 'wx' });
      return run();
    } finally {
      renameSync(backup, target);
    }
  } finally {
    // Keep the backup available if restoring the original fails.
    if (!existsSync(backup)) rmdirSync(temporary);
  }
}

function runControl(control) {
  assert.ok(
    Object.values(networkInterfaces())
      .flat()
      .every(({ internal }) => internal),
    'Run the evidence controls in a network-disabled environment',
  );
  const directory = mkdtempSync(join(tmpdir(), 'verify-local-control-'));
  const log = join(directory, 'output');
  try {
    const env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      TMPDIR: directory,
      NETSPAN_TOOLCHAIN_DIR: process.env.NETSPAN_TOOLCHAIN_DIR,
      NETSPAN_INSTALL_POLICY_STORE: process.env.NETSPAN_INSTALL_POLICY_STORE,
      NETSPAN_CONSUMER_PROVISION_DIR: process.env.NETSPAN_CONSUMER_PROVISION_DIR,
      NETSPAN_CONSUMER_PROVISION_MANIFEST_SHA256:
        process.env.NETSPAN_CONSUMER_PROVISION_MANIFEST_SHA256,
    };
    assert.ok(env.PATH && env.HOME && env.NETSPAN_TOOLCHAIN_DIR, 'Use the provisioned test home');
    const fd = openSync(log, 'wx');
    let result;
    try {
      result = withDefect(control, () =>
        spawnSync('npm', ['run', 'verify:local'], { cwd: root, env, stdio: ['ignore', fd, fd] }),
      );
    } finally {
      closeSync(fd);
    }
    const output = stripVTControlCharacters(readFileSync(log, 'utf8'));
    console.log(output.trimEnd());
    if (result.error) throw result.error;
    assert.equal(result.signal, null);
    const starts = [...output.matchAll(/^\[verify:local\] RUN ([\w:-]+)$/gm)];
    const results = [...output.matchAll(/^\[verify:local\] (PASS|FAIL) ([\w:-]+)(?: \(.*\))?$/gm)];
    assert.deepEqual(
      starts.map((match) => match[1]),
      operations,
    );
    assert.deepEqual(
      results.map((match) => match[2]),
      operations,
    );
    if (!control) {
      assert.equal(result.status, 0);
      assert.ok(results.every((match) => match[1] === 'PASS'));
      assert.doesNotMatch(output, /^> node scripts\/check-security\.mjs(?: (?:full|audit))?$/m);
      assert.doesNotMatch(output, /^audit(?::| unavailable:)|^advisory: high\/critical/m);
      assert.match(output, /Registry audit is a separate required gate/);
    } else {
      assert.ok(result.status > 0);
      const index = operations.indexOf(control.operation);
      assert.equal(results[index][1], 'FAIL', `${control.operation} accepted the defect`);
      assert.match(output.slice(starts[index].index, results[index].index), control.diagnostic);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

// Native evidence entry point. Use a disposable, fully tracked candidate checkout in a
// credential-free Linux runner with a HOME outside /tmp. See the offline prerequisites in README.md.
//
// (
//   status=0
//   for control in clean type lint format test licence secret toolchain; do
//     unshare --user --map-root-user --net -- env -i PATH="$PATH" HOME="$verify_home" \
//       NETSPAN_TOOLCHAIN_DIR="$verify_toolchain" NETSPAN_INSTALL_POLICY_STORE="$verify_policy_store" \
//       NETSPAN_CONSUMER_PROVISION_DIR="$verify_consumer" \
//       NETSPAN_CONSUMER_PROVISION_MANIFEST_SHA256="$verify_consumer_sha256" \
//       node tests/contract/verify-local.test.mjs "$control" || status=1
//   done
//   exit "$status"
// )
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , control, ...extra] = process.argv;
  assert.ok(Object.hasOwn(controls, control) && extra.length === 0, 'Specify one named control');
  runControl(controls[control]);
} else {
  const { expect, it } = await import('vitest');

  function withOfflineRunner({ failingOperation = '', failure = 'exit' } = {}, check) {
    const directory = mkdtempSync(join(tmpdir(), 'verify-local-runner-'));
    try {
      if (failure !== 'spawn')
        writeFileSync(
          join(directory, 'npm'),
          [
            '#!/bin/sh',
            'printf "npm %s\\n" "$*"',
            'if [ "$3" = test:coverage ]; then',
            '  [ -d "$NETSPAN_COVERAGE_DIR" ] || exit 91',
            '  printf "reports %s\\n" "$NETSPAN_COVERAGE_DIR"',
            'elif [ -n "$NETSPAN_COVERAGE_DIR" ]; then',
            '  exit 92',
            'fi',
            'if [ "$3" = "$NETSPAN_TEST_FAILURE" ]; then',
            '  [ "$NETSPAN_TEST_FAILURE_MODE" != signal ] || kill -TERM "$$"',
            '  exit 23',
            'fi',
            '',
          ].join('\n'),
          { mode: 0o700 },
        );
      const result = spawnSync(process.execPath, [join(root, 'scripts/verify-local.mjs')], {
        cwd: root,
        encoding: 'utf8',
        env: {
          PATH: directory,
          TMPDIR: directory,
          NETSPAN_TEST_FAILURE: failingOperation,
          NETSPAN_TEST_FAILURE_MODE: failure,
        },
      });
      expect(result.error).toBeUndefined();
      expect(result.signal).toBeNull();
      check(result, directory);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }

  it('wires the verify:local package script to the local verification runner', () => {
    const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    expect(scripts['verify:local']).toBe('node scripts/verify-local.mjs');
  });

  it('executes every approved operation in order, including the local security check', () => {
    withOfflineRunner({}, ({ status, stdout, stderr }, directory) => {
      expect(status, stderr).toBe(0);
      const calls = [...stdout.matchAll(/^npm (.*)$/gm)].map((match) => match[1]);
      expect(calls).toEqual(
        operations.map((operation) => {
          const args = `--offline run ${operation}`;
          return operation === 'test' || operation === 'test:coverage'
            ? `${args} -- --configLoader=native --no-cache --no-fsModuleCache`
            : args;
        }),
      );
      const reports = stdout.match(/^reports (.+)$/m)?.[1];
      expect(reports).toBeDefined();
      expect(dirname(reports)).toBe(directory);
      expect(existsSync(reports)).toBe(true);
    });
  });

  it.each(operations)(
    'reports a non-zero exit from %s and still runs all operations',
    (operation) => {
      withOfflineRunner({ failingOperation: operation }, ({ status, stdout, stderr }) => {
        expect(status).toBe(1);
        expect(stdout).toContain(`[verify:local] FAIL ${operation} (exit 23)`);
        expect(
          [...stdout.matchAll(/^npm --offline run ([\w:-]+)/gm)].map((match) => match[1]),
        ).toEqual(operations);
        expect(stderr.trim()).toBe(`[verify:local] Failed operations: ${operation}`);
      });
    },
  );

  it.each(operations)('fails when %s terminates by signal', (operation) => {
    withOfflineRunner(
      { failingOperation: operation, failure: 'signal' },
      ({ status, stdout, stderr }) => {
        expect(status).toBe(1);
        expect(stdout).toContain(`[verify:local] FAIL ${operation} (SIGTERM)`);
        expect(stderr.trim()).toBe(`[verify:local] Failed operations: ${operation}`);
      },
    );
  });

  it('reports a spawn error as failure for every operation', () => {
    withOfflineRunner({ failure: 'spawn' }, ({ status, stdout, stderr }) => {
      expect(status).toBe(1);
      for (const operation of operations)
        expect(stdout).toContain(`[verify:local] FAIL ${operation} (spawnSync npm ENOENT)`);
      expect(stderr.trim()).toBe(`[verify:local] Failed operations: ${operations.join(', ')}`);
    });
  });

  it('rejects extra arguments before starting any verification operation', () => {
    const { status, stdout, stderr, error } = spawnSync(
      process.execPath,
      [join(root, 'scripts/verify-local.mjs'), 'typecheck', '--version'],
      { cwd: root, encoding: 'utf8' },
    );
    expect(error).toBeUndefined();
    expect(status).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toContain('no arguments');
  });
}
