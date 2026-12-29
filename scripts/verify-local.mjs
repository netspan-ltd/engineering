import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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

// The host supplies the isolation boundary. Each package script keeps its own prerequisites.
if (process.argv.length !== 2) {
  console.error('Usage: node scripts/verify-local.mjs (no arguments)');
  process.exitCode = 1;
} else {
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  const failed = [];
  for (const operation of operations) {
    console.log(`[verify:local] RUN ${operation}`);
    const args = ['--offline', 'run', operation];
    if (operation === 'test' || operation === 'test:coverage') {
      // Vitest's bundled config loader and disk caches write into node_modules by default.
      args.push('--', '--configLoader=native', '--no-cache', '--no-fsModuleCache');
    }
    let env = process.env;
    if (operation === 'test:coverage') {
      const reports = mkdtempSync(join(tmpdir(), 'netspan-coverage-'));
      env = { ...env, NETSPAN_COVERAGE_DIR: reports };
      console.log(`[verify:local] Coverage reports directory ${reports}`);
    }
    const { status, signal, error } = spawnSync('npm', args, {
      cwd,
      env,
      stdio: 'inherit',
    });
    if (status === 0) {
      console.log(`[verify:local] PASS ${operation}`);
    } else {
      failed.push(operation);
      const reason = error?.message ?? signal ?? `exit ${status}`;
      console.log(`[verify:local] FAIL ${operation} (${reason})`);
    }
  }
  if (failed.length > 0) {
    console.error(`[verify:local] Failed operations: ${failed.join(', ')}`);
    process.exitCode = 1;
  } else {
    console.log(
      '[verify:local] Registry audit is a separate required gate (check:security:audit).',
    );
  }
}
