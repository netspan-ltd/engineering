import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    allowOnly: false,
    exclude: [...configDefaults.exclude, 'tests/eslint/fixtures/**'],
  },
});
