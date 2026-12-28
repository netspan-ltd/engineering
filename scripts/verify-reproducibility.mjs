// Network-bound (~170 MB per room) and long-running: invoked only via
// pnpm run verify:repro and the weekly scheduled.yml, not pnpm verify or pnpm test.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolvePnpmBinaryPath } from './check-toolchain.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function runProof() {
  const pnpmVersion = JSON.parse(readFileSync(join(root, 'toolchain.lock.json'), 'utf8')).pnpm;
  const cache = join(homedir(), '.cache');
  mkdirSync(cache, { recursive: true });
  const base = mkdtempSync(join(homedir(), '.cache', 'repro-'));
  const cleanup = () => {
    try {
      rmSync(base, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  };
  const onSignal = () => {
    cleanup();
    process.exit(1);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, onSignal);
  try {
    const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root });
    const others = execFileSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], {
      cwd: root,
    });
    const snapshotTar = join(base, 'snapshot.tar');
    execFileSync(
      'tar',
      [
        '--sort=name',
        '--mtime=@0',
        '--owner=0',
        '--group=0',
        '--numeric-owner',
        '--null',
        '-T',
        '-',
        '-cf',
        snapshotTar,
      ],
      {
        cwd: root,
        input: Buffer.concat([tracked, others]),
      },
    );
    const snapshotId = sha256(readFileSync(snapshotTar));
    const rooms = [0, 1].map((index) => join(base, `room${index}`));

    for (const [index, room] of rooms.entries()) {
      try {
        for (const dir of [
          'src',
          'home',
          'toolchain',
          'xdg-data',
          'xdg-cache',
          'xdg-config',
          'xdg-state',
          'tmp',
        ]) {
          mkdirSync(join(room, dir), { recursive: true });
        }
        const src = join(room, 'src');
        execFileSync('tar', ['-C', src, '-xf', snapshotTar]);
        const npmrc = join(room, 'noauth.npmrc');
        writeFileSync(npmrc, 'registry=https://registry.npmjs.org/\n');
        const globalNpmrc = join(room, 'empty-global.npmrc');
        writeFileSync(globalNpmrc, '');
        // Allowlist only — never spread process.env. A host PNPM_HOME, npm_config_cache, XDG_CONFIG_HOME
        // (pnpm config/auth) or auth token would otherwise leak into the room, so a pre-populated or poisoned
        // host store would feed BOTH rooms and still "reproduce", and writes would escape the room. Carry only
        // network/runtime essentials; redirect every state/config/cache/temp dir into the room.
        const CARRY = [
          'PATH',
          'LANG',
          'LC_ALL',
          'LC_CTYPE',
          'TERM',
          'HTTP_PROXY',
          'HTTPS_PROXY',
          'NO_PROXY',
          'http_proxy',
          'https_proxy',
          'no_proxy',
          'NODE_EXTRA_CA_CERTS',
          'SSL_CERT_FILE',
          'SSL_CERT_DIR',
        ];
        const env = { CI: 'true' };
        for (const key of CARRY) {
          if (process.env[key] !== undefined) env[key] = process.env[key];
        }
        Object.assign(env, {
          HOME: join(room, 'home'),
          XDG_DATA_HOME: join(room, 'xdg-data'),
          XDG_CACHE_HOME: join(room, 'xdg-cache'),
          XDG_CONFIG_HOME: join(room, 'xdg-config'),
          XDG_STATE_HOME: join(room, 'xdg-state'),
          TMPDIR: join(room, 'tmp'),
          NETSPAN_TOOLCHAIN_DIR: join(room, 'toolchain'),
          NPM_CONFIG_USERCONFIG: npmrc,
          NPM_CONFIG_GLOBALCONFIG: globalNpmrc,
        });
        for (const operation of ['provision', 'install:frozen']) {
          try {
            execFileSync(process.execPath, [join(src, 'scripts', 'toolchain.mjs'), operation], {
              cwd: src,
              env,
              stdio: 'inherit',
            });
          } catch (error) {
            throw new Error(`${operation} failed: ${error.message}`);
          }
        }
      } catch (error) {
        throw new Error(`room${index} setup/install failed: ${error.message}`);
      }
    }

    const results = rooms.map((room, index) => {
      try {
        const lock = sha256(readFileSync(join(room, 'src', 'pnpm-lock.yaml')));
        const storeEntries = readdirSync(join(room, 'src', 'node_modules', '.pnpm')).sort();
        if (storeEntries.length === 0)
          throw new Error('node_modules/.pnpm is empty (no packages installed)');
        const store = sha256(storeEntries.join('\n'));
        const binary = readFileSync(resolvePnpmBinaryPath(join(room, 'toolchain')));
        if (binary.length === 0) throw new Error('native pnpm binary is empty');
        return { lock, store, bin: sha256(binary) };
      } catch (error) {
        throw new Error(`room${index} fingerprint failed: ${error.message}`);
      }
    });
    const [first, second] = results;
    console.log(`toolchain=node ${process.version} / pnpm ${pnpmVersion}`);
    console.log(`platform=${process.platform}-${process.arch}`);
    console.log(`snapshot=${snapshotId}`);
    console.log(`lock=${first.lock}/${second.lock}`);
    console.log(`pnpm=${first.store}/${second.store}`);
    console.log(`bin=${first.bin}/${second.bin}`);
    for (const key of ['lock', 'store', 'bin']) {
      if (first[key] !== second[key]) throw new Error(`${key} digest mismatch`);
    }
    console.log(
      `scope=same-toolchain, same-platform (${process.platform}-${process.arch}) reproducibility for the identified snapshot; NOT a cross-platform claim`,
    );
  } finally {
    cleanup();
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.removeListener(signal, onSignal);
  }
}

try {
  runProof();
  console.log('REPRO_OK');
} catch (error) {
  console.error(`Reproducibility proof failed: ${error.message}`);
  process.exitCode = 1;
}
