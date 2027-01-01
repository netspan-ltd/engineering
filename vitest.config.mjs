import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { configDefaults, defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  test: {
    allowOnly: false,
    exclude: [...configDefaults.exclude, 'tests/eslint/fixtures/**', 'tests/astro/fixtures/**'],
    coverage: {
      provider: 'v8',
      reportsDirectory: process.env.NETSPAN_COVERAGE_DIR ?? join(root, 'coverage'),
      include: [
        'scripts/api-surface.mjs',
        'scripts/effective-config.mjs',
        'scripts/semver-classify.mjs',
        'scripts/release-plan.mjs',
      ],
      thresholds: { lines: 85, statements: 85, functions: 85, branches: 80 },
    },
  },
});
