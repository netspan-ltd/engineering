import { spawnSync } from 'node:child_process';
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

// Relay supplies the isolation boundary. Each package script keeps its own prerequisites.
if (process.argv.length !== 2) {
  console.error('Usage: node scripts/verify-local.mjs (no arguments)');
  process.exitCode = 1;
} else {
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  const failed = [];
  for (const operation of operations) {
    console.log(`[verify:local] RUN ${operation}`);
    const { status, signal, error } = spawnSync('npm', ['--offline', 'run', operation], {
      cwd,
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
