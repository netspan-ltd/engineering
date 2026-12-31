import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));
const domFixture = 'node/invalid/dom-in-node.ts';
const nodeGlobalFixture = 'browser/invalid/node-global-in-browser.ts';

// Each nested array lists the accepted codes for one required diagnostic.
const cases = [
  ['base', 'base/valid/ok.ts', []],
  ['base', 'base/invalid/unchecked-index.ts', [[2532, 18048], [4111]]],
  ['base', 'base/invalid/omitted-optional.ts', [[2375, 2412]]],
  ['base', 'base/invalid/missing-override.ts', [[4114]]],
  ['base', 'base/invalid/missing-return.ts', [[7030], [7029]]],
  ['base', 'base/invalid/implicit-any.ts', [[7006], [18046]]],
  ['node', 'node/valid/node-ok.ts', []],
  ['node', domFixture, [[2304, 2552]]],
  ['node', nodeGlobalFixture, []],
  ['browser', 'browser/valid/browser-ok.ts', []],
  ['browser', nodeGlobalFixture, [[2580, 2591]]],
  ['browser', domFixture, []],
  ['astro', 'astro/valid/astro-overlay-ok.ts', []],
  ['astro', 'astro/invalid/unchecked-index.ts', [[2532, 18048], [4111]]],
];

function formatDiagnostics(diagnostics) {
  return ts.formatDiagnostics(diagnostics, {
    getCanonicalFileName: (filename) => filename,
    getCurrentDirectory: ts.sys.getCurrentDirectory,
    getNewLine: () => ts.sys.newLine,
  });
}

describe('shared TypeScript config fixtures', () => {
  it('isolates ambient @types per profile (framework-independent and browser exclude Node typings)', () => {
    const profiles = [
      ['base.json', []],
      ['browser.json', []],
      ['node.json', ['node']],
    ];

    for (const [file, expectedTypes] of profiles) {
      const configPath = fileURLToPath(import.meta.resolve(`@netspan/tsconfig/${file}`));
      const config = ts.readConfigFile(configPath, ts.sys.readFile);
      expect(config.error, config.error && formatDiagnostics([config.error])).toBeUndefined();

      const parsed = ts.parseJsonConfigFileContent(
        config.config,
        ts.sys,
        dirname(configPath),
        undefined,
        configPath,
      );
      // TypeScript 6.0 auto-includes @types only with types: ["*"]. The base
      // profile relies on types: [] on 5.9.x, so check the config across versions.
      expect(parsed.options.types, file).toEqual(expectedTypes);

      if (file === 'base.json') {
        const baseOptions = parsed.options;
        expect(baseOptions.strict).toBe(true);
        expect(baseOptions.verbatimModuleSyntax).toBe(true);
        expect(baseOptions.module).toBe(ts.ModuleKind.NodeNext);
        expect(baseOptions.moduleResolution).toBe(ts.ModuleResolutionKind.NodeNext);
      }
    }
  });

  it('publishes the Astro overlay target, libs and jsx over the base strict family', () => {
    const configPath = fileURLToPath(import.meta.resolve('@netspan/tsconfig/astro.json'));
    const config = ts.readConfigFile(configPath, ts.sys.readFile);
    expect(config.error, config.error && formatDiagnostics([config.error])).toBeUndefined();

    const { options } = ts.parseJsonConfigFileContent(
      config.config,
      ts.sys,
      dirname(configPath),
      undefined,
      configPath,
    );
    expect(options.target).toBe(ts.ScriptTarget.ES2023);
    // TypeScript 6.0 folds dom.iterable into dom and defaults to newer libs, so no fixture can
    // detect a dropped entry by compiling; the published list is asserted here instead.
    expect([...options.lib].sort()).toEqual([
      'lib.dom.d.ts',
      'lib.dom.iterable.d.ts',
      'lib.es2023.d.ts',
    ]);
    expect(options.jsx).toBe(ts.JsxEmit.Preserve);
    expect(options.jsxImportSource).toBe('astro');
    expect(options.strict).toBe(true);
    expect(options.noUncheckedIndexedAccess).toBe(true);
    expect(options.module).toBe(ts.ModuleKind.NodeNext);
  });

  it.each(cases)('%s profile checks %s', (profile, fixture, expectedCodes) => {
    const fixturePath = join(fixtures, fixture);
    const source = readFileSync(fixturePath, 'utf8');
    expect(source).not.toMatch(/@ts-(?:ignore|expect-error|nocheck)\b/);

    const configPath = join(fixtures, profile, 'tsconfig.json');
    const config = ts.readConfigFile(configPath, ts.sys.readFile);
    expect(config.error, config.error && formatDiagnostics([config.error])).toBeUndefined();

    const parsed = ts.parseJsonConfigFileContent(
      config.config,
      ts.sys,
      dirname(configPath),
      undefined,
      configPath,
    );
    expect(parsed.errors, formatDiagnostics(parsed.errors)).toHaveLength(0);
    expect(parsed.fileNames).toContain(fixturePath);

    const program = ts.createProgram([fixturePath], parsed.options);
    const diagnostics = ts.getPreEmitDiagnostics(program);
    const details = formatDiagnostics(diagnostics) || 'The compiler returned no diagnostics.';
    expect(diagnostics, details).toHaveLength(expectedCodes.length);
    expect(
      diagnostics.every(({ file }) => file?.fileName === fixturePath),
      details,
    ).toBe(true);

    const codes = diagnostics.map(({ code }) => code);
    for (const acceptedCodes of expectedCodes) {
      expect(
        codes.some((code) => acceptedCodes.includes(code)),
        details,
      ).toBe(true);
    }
  });
});
