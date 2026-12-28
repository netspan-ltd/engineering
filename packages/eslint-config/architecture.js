import tseslint from 'typescript-eslint';

const typescriptFiles = '**/*.{ts,tsx,mts,cts}';

// Append after the base or TypeScript profile. Overlapping policies replace rule options.
export function restrictImports({ files, paths = [], patterns = [] }) {
  const restrictions = { paths, patterns };

  return [
    {
      name: 'netspan/architecture',
      files,
      rules: {
        'no-restricted-imports': ['error', restrictions],
      },
    },
    {
      name: 'netspan/architecture-typescript',
      files: files.map((pattern) => [
        ...(Array.isArray(pattern) ? pattern : [pattern]),
        typescriptFiles,
      ]),
      languageOptions: {
        parser: tseslint.parser,
      },
      plugins: {
        '@typescript-eslint': tseslint.plugin,
      },
      rules: {
        'no-restricted-imports': 'off',
        '@typescript-eslint/no-restricted-imports': ['error', restrictions],
      },
    },
  ];
}
