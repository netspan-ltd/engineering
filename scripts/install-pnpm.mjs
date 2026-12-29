import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getVerifiedPnpm, resolveToolchainDir } from './check-toolchain.mjs';

export function installPnpm({
  frozen = false,
  root = resolve(dirname(fileURLToPath(import.meta.url)), '..'),
  binary = getVerifiedPnpm(resolveToolchainDir()),
  spawnImpl = spawnSync,
  nowEnv = process.env,
} = {}) {
  const env = { ...nowEnv };
  for (const key of Object.keys(env))
    if (key !== 'PNPM_CONFIG_HOME' && /^(npm|pnpm)_config_/i.test(key)) delete env[key];
  const cache = join(env.HOME ?? homedir(), '.cache');
  mkdirSync(cache, { recursive: true });
  const temp = mkdtempSync(join(cache, 'toolchain-install-'));
  try {
    const config = join(temp, 'noauth.npmrc');
    const globalConfig = join(temp, 'global.npmrc');
    writeFileSync(config, 'registry=https://registry.npmjs.org/\n', { mode: 0o600 });
    writeFileSync(globalConfig, '', { mode: 0o600 });
    env.NPM_CONFIG_USERCONFIG = config;
    env.NPM_CONFIG_GLOBALCONFIG = globalConfig;
    env.pnpm_config_globalconfig = globalConfig;
    env.pnpm_config_manage_package_manager_versions = 'false';
    env.pnpm_config_pm_on_fail = 'error';
    const args = [
      'install',
      '--ignore-scripts',
      '--ignore-pnpmfile',
      ...(frozen ? ['--frozen-lockfile'] : []),
    ];
    const result = spawnImpl(binary, args, { cwd: root, stdio: 'inherit', env });
    if (result.error) throw result.error;
    return result.signal ? 1 : (result.status ?? 1);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
