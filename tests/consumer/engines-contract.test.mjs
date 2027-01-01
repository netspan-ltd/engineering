import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { resolveNpmCli } from '../../scripts/check-toolchain.mjs';
import { root } from '../../scripts/lib/consumer-artifacts.mjs';

const { satisfies } = createRequire(resolveNpmCli())('semver');
const nodeRange = '^22.23.4 || ^24.16.0 || ^26.3.0';
const supported = ['22.23.4', '24.16.0', '26.3.0', '22.24.0', '24.24.0', '26.15.1'];
const unsupported = ['22.23.3', '24.15.99', '26.2.99', '23.0.0', '25.0.0', '27.0.0'];

it.each(['eslint-config', 'prettier-config', 'tsconfig'])(
  'declares the Node contract for %s',
  (name) => {
    const manifest = JSON.parse(readFileSync(join(root, 'packages', name, 'package.json'), 'utf8'));
    const range = manifest.engines?.node;
    expect(range).toBe(nodeRange);
    for (const node of supported) expect(satisfies(node, range), node).toBe(true);
    for (const node of unsupported) expect(satisfies(node, range), node).toBe(false);
  },
);
