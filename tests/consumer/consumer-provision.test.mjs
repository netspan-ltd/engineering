import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { controlledPnpm, root, sha256 } from '../../scripts/lib/consumer-artifacts.mjs';
import {
  sealConsumerProvision,
  seedConsumerProvision,
} from '../../scripts/lib/consumer-provision.mjs';

const digestEnv = 'NETSPAN_CONSUMER_PROVISION_MANIFEST_SHA256';
const provisionEnv = 'NETSPAN_CONSUMER_PROVISION_DIR';

beforeEach(() => vi.stubEnv(digestEnv, undefined));
afterEach(() => vi.unstubAllEnvs());

function withProvision(test) {
  const temp = mkdtempSync(join(tmpdir(), 'consumer-provision-test-'));
  const provision = join(temp, 'provision');
  const cache = join(provision, 'cache');
  const store = join(provision, 'store');
  const metadata = join(cache, 'metadata');
  const manifest = join(provision, 'manifest.json');
  const scratch = join(temp, 'scratch');
  for (const dir of [provision, cache, store, scratch]) mkdirSync(dir);
  writeFileSync(metadata, 'approved metadata');
  writeFileSync(join(cache, 'lockfile-verified.jsonl'), 'recorded policy verdict');
  writeFileSync(join(store, 'package'), 'approved package');
  try {
    const digest = sealConsumerProvision(provision, root);
    test({ temp, provision, cache, metadata, manifest, scratch, digest });
  } finally {
    for (const dir of [provision, cache, store]) chmodSync(dir, 0o700);
    rmSync(temp, { recursive: true, force: true });
  }
}

function overwrite(path, bytes) {
  chmodSync(path, 0o600);
  writeFileSync(path, bytes);
  chmodSync(path, 0o444);
}

it('refuses offline verification without a consumer provision directory', () => {
  vi.stubEnv('npm_config_offline', 'true');
  vi.stubEnv(provisionEnv, undefined);
  withProvision(({ scratch }) => {
    expect(() => controlledPnpm(scratch)).toThrow(
      'Offline consumer verification requires NETSPAN_CONSUMER_PROVISION_DIR',
    );
    expect(readdirSync(scratch)).toEqual([]);
  });
});

it('seeds isolated offline pnpm with a valid expected manifest digest', () => {
  withProvision(({ provision, scratch, manifest, digest }) => {
    expect(digest).toBe(sha256(readFileSync(manifest)));
    vi.stubEnv('npm_config_offline', 'true');
    vi.stubEnv(provisionEnv, provision);
    vi.stubEnv(digestEnv, digest);
    const { env, offline } = controlledPnpm(scratch);
    expect(offline).toBe(true);
    expect(env.pnpm_config_offline).toBe('true');
    expect(env.pnpm_config_cache_dir).toBe(join(scratch, 'cache'));
    expect(env.pnpm_config_store_dir).toBe(join(scratch, 'store'));
    expect(readFileSync(join(scratch, 'cache', 'metadata'), 'utf8')).toBe('approved metadata');
    expect(readFileSync(join(scratch, 'store', 'package'), 'utf8')).toBe('approved package');
  });
});

it.each([
  ['missing', undefined],
  ['empty', ''],
  ['malformed', 'not-a-sha256'],
])('refuses to seed offline pnpm with a %s expected manifest digest', (_mode, expected) => {
  withProvision(({ provision, scratch }) => {
    vi.stubEnv('npm_config_offline', 'true');
    vi.stubEnv(provisionEnv, provision);
    vi.stubEnv(digestEnv, expected);
    expect(() => controlledPnpm(scratch)).toThrow(
      'Offline consumer verification requires a valid NETSPAN_CONSUMER_PROVISION_MANIFEST_SHA256',
    );
    const entries = readdirSync(scratch);
    expect(entries).not.toContain('cache');
    expect(entries).not.toContain('store');
  });
});

it('rejects a rewritten manifest even when its recorded metadata digest matches', () => {
  withProvision(({ provision, metadata, manifest, scratch, digest }) => {
    const changed = 'changed metadata';
    overwrite(metadata, changed);
    const evidence = JSON.parse(readFileSync(manifest, 'utf8'));
    evidence.entries['cache/metadata'].sha256 = sha256(changed);
    overwrite(manifest, JSON.stringify(evidence));
    vi.stubEnv(digestEnv, digest);
    expect(() => seedConsumerProvision(provision, scratch, root)).toThrow(
      'Consumer provisioning manifest digest mismatch',
    );
    expect(readdirSync(scratch)).toEqual([]);
  });
});

it.each(['pnpm-lock.yaml', 'toolchain.lock.json'])(
  'rejects stale inputs when %s differs',
  (file) => {
    withProvision(({ temp, provision, scratch, digest }) => {
      for (const pin of ['pnpm-lock.yaml', 'toolchain.lock.json']) {
        writeFileSync(
          join(temp, pin),
          pin === file ? 'changed input' : readFileSync(join(root, pin)),
        );
      }
      vi.stubEnv(digestEnv, digest);
      expect(() => seedConsumerProvision(provision, scratch, temp)).toThrow(
        'Stale consumer provisioning inputs',
      );
    });
  },
);

it('rejects a file omitted from the manifest', () => {
  withProvision(({ provision, manifest, scratch }) => {
    const evidence = JSON.parse(readFileSync(manifest, 'utf8'));
    delete evidence.entries['cache/metadata'];
    overwrite(manifest, JSON.stringify(evidence));
    vi.stubEnv(digestEnv, sha256(readFileSync(manifest)));
    expect(() => seedConsumerProvision(provision, scratch, root)).toThrow(
      'Unrecorded consumer provisioning entry cache/metadata',
    );
  });
});

it('rejects a recorded file missing from the provision', () => {
  withProvision(({ provision, cache, scratch, digest }) => {
    chmodSync(cache, 0o700);
    rmSync(join(cache, 'lockfile-verified.jsonl'));
    chmodSync(cache, 0o555);
    vi.stubEnv(digestEnv, digest);
    expect(() => seedConsumerProvision(provision, scratch, root)).toThrow(
      'Missing consumer provisioning entries',
    );
  });
});

it.each([
  ['an unrecorded file', (path) => writeFileSync(path, 'extra'), 'Unrecorded'],
  ['a symlink', (path) => symlinkSync('metadata', path), 'Invalid'],
])('rejects %s added to the provision', (_entry, add, diagnostic) => {
  withProvision(({ provision, cache, scratch, digest }) => {
    chmodSync(cache, 0o700);
    add(join(cache, 'extra'));
    chmodSync(cache, 0o555);
    vi.stubEnv(digestEnv, digest);
    expect(() => seedConsumerProvision(provision, scratch, root)).toThrow(
      `${diagnostic} consumer provisioning entry cache/extra`,
    );
  });
});

it.each([
  ['file', 'cache/metadata', 0o644],
  ['directory', 'cache', 0o755],
])('rejects a writable %s in the provision', (type, path, mode) => {
  withProvision(({ provision, scratch, digest }) => {
    chmodSync(join(provision, path), mode);
    vi.stubEnv(digestEnv, digest);
    expect(() => seedConsumerProvision(provision, scratch, root)).toThrow(
      `Invalid ${type} mode for ${path}`,
    );
  });
});

it('rejects a per-file digest mismatch', () => {
  withProvision(({ provision, metadata, scratch, digest }) => {
    overwrite(metadata, 'changed metadata');
    vi.stubEnv(digestEnv, digest);
    expect(() => seedConsumerProvision(provision, scratch, root)).toThrow(
      'Consumer provisioning digest mismatch for cache/metadata',
    );
  });
});
