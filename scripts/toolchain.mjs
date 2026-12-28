import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = dirname(fileURLToPath(import.meta.url));
const operations = {
  provision: ['provision-pnpm.mjs', 'check-toolchain.mjs'],
  verify: ['check-toolchain.mjs', 'check-toolchain-integrity.mjs'],
  install: ['check-toolchain.mjs', 'install-create.mjs'],
  'install:frozen': ['check-toolchain.mjs', 'install-frozen.mjs'],
};
const args = process.argv.slice(2);
if (args.length !== 1 || !Object.hasOwn(operations, args[0])) {
  console.error(
    'Usage: node scripts/toolchain.mjs <provision|verify|install|install:frozen> (no additional arguments)',
  );
  process.exitCode = 1;
} else {
  let child;
  let cancelled = false;
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) {
    process.on(signal, () => {
      cancelled = true;
      if (child?.pid) {
        try {
          process.kill(-child.pid, signal);
        } catch (error) {
          if (error.code !== 'ESRCH') throw error;
        }
      }
    });
  }
  for (const script of operations[args[0]]) {
    if (cancelled) break;
    const status = await new Promise((resolve) => {
      child = spawn(process.execPath, [join(scripts, script)], {
        stdio: 'inherit',
        detached: true,
      });
      child.once('error', (error) => {
        console.error(`Toolchain child failed: ${error.message}`);
        resolve(1);
      });
      child.once('exit', (code, signal) => resolve(signal ? 1 : (code ?? 1)));
    });
    child = undefined;
    if (cancelled || status !== 0) {
      process.exitCode = cancelled ? 1 : status;
      break;
    }
  }
  if (cancelled) process.exitCode = 1;
}
