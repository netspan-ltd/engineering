import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import overrideConfig from '@netspan/eslint-config/astro';
import * as astroParser from 'astro-eslint-parser';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));

function spawnPeerProbe(missingPeers, probe, { provideLegacyA11y = false, legacyA11yStub } = {}) {
  const script = `
    import assert from 'node:assert/strict';
    import { registerHooks } from 'node:module';

    const missing = ${JSON.stringify(missingPeers)};
    const stubSource = ${JSON.stringify(legacyA11yStub)};
    const stubUrl = new URL('./jsx-a11y-stub.cjs', import.meta.url).href;
    // Cover ESM imports and the Astro preset's synchronous createRequire lookup.
    registerHooks({
      resolve(specifier, context, nextResolve) {
        if (missing.includes(specifier) || missing.some((peer) => specifier.startsWith(peer + '/'))) {
          throw Object.assign(new Error('Cannot find package ' + specifier), {
            code: 'ERR_MODULE_NOT_FOUND',
          });
        }
        if (specifier === 'eslint-plugin-jsx-a11y') {
          if (stubSource) return { url: stubUrl, format: 'commonjs', shortCircuit: true };
          if (${provideLegacyA11y}) {
            // Stand in for a consumer's legacy plugin using an installed plugin with a full preset.
            return nextResolve('eslint-plugin-jsx-a11y-x', context);
          }
        }
        return nextResolve(specifier, context);
      },
      load(url, context, nextLoad) {
        if (url === stubUrl && stubSource) {
          return { source: stubSource, format: 'commonjs', shortCircuit: true };
        }
        return nextLoad(url, context);
      },
    });

    ${probe}
  `;

  return spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: root,
    encoding: 'utf8',
    timeout: 10_000,
  });
}

function probePeerResolution(missingPeers = [], provideLegacyA11y = false) {
  const probe = `
    import { createRequire } from 'node:module';
    import { ESLint } from 'eslint';

    for (const peer of ['eslint-plugin-astro', 'astro-eslint-parser', 'eslint-plugin-jsx-a11y-x']) {
      if (missing.includes(peer)) {
        assert.throws(() => import.meta.resolve(peer), { code: 'ERR_MODULE_NOT_FOUND' });
      } else {
        assert.ok(import.meta.resolve(peer).startsWith('file:'));
      }
    }
    const require = createRequire(import.meta.url);
    if (missing.includes('eslint-plugin-jsx-a11y-x')) {
      assert.throws(() => require.resolve('eslint-plugin-jsx-a11y-x'), {
        code: 'ERR_MODULE_NOT_FOUND',
      });
      assert.throws(() => require('eslint-plugin-jsx-a11y-x'), { code: 'ERR_MODULE_NOT_FOUND' });
    } else {
      assert.ok(require('eslint-plugin-jsx-a11y-x'));
    }

    const { default: base } = await import('@netspan/eslint-config');
    const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: base });
    const [result] = await eslint.lintText('debugger;', { filePath: 'x.js' });
    assert.equal(result.fatalErrorCount, 0);
    assert.deepEqual(result.messages.map(({ ruleId }) => ruleId), ['no-debugger']);
    console.log('Base config linted successfully');

    if (${provideLegacyA11y}) {
      const { default: upstream } = await import('eslint-plugin-astro');
      const preset = upstream.configs['flat/jsx-a11y-recommended'];
      assert.ok(preset.some(({ rules }) => rules?.['astro/jsx-a11y/alt-text']));
      assert.equal(
        upstream.rules['jsx-a11y/alt-text'].meta.docs.extensionRule.plugin,
        'eslint-plugin-jsx-a11y-x',
      );
      console.log('Astro preset has accessibility rules through the legacy lookup');
    }

    const { default: astro } = await import('@netspan/eslint-config/astro');
    const astroESLint = new ESLint({ overrideConfigFile: true, overrideConfig: astro });
    const config = await astroESLint.calculateConfigForFile('x.astro');
    assert.equal(config.languageOptions.parser.meta.name, 'astro-eslint-parser');
    assert.equal(config.processor.meta.name, 'astro/client-side-ts');
    assert.ok(config.rules['astro/jsx-a11y/alt-text'][0] > 0);
  `;
  return spawnPeerProbe(missingPeers, probe, { provideLegacyA11y });
}

function probePrettierPeerResolution(missingPeers = []) {
  const probe = `
    import { format } from 'prettier';

    const peer = 'prettier-plugin-astro';
    if (missing.includes(peer)) {
      assert.throws(() => import.meta.resolve(peer), { code: 'ERR_MODULE_NOT_FOUND' });
    } else {
      assert.ok(import.meta.resolve(peer).startsWith('file:'));
    }

    const { default: base } = await import('@netspan/prettier-config');
    const formatted = await format('const greeting="hello"', { ...base, filepath: 'x.js' });
    assert.equal(formatted, "const greeting = 'hello';\\n");
    console.log('Base config formatted successfully');

    const { default: astro } = await import('@netspan/prettier-config/astro');
    assert.deepEqual(astro.plugins, [peer]);
    assert.deepEqual(astro.overrides, [{ files: '*.astro', options: { parser: 'astro' } }]);
  `;
  return spawnPeerProbe(missingPeers, probe);
}

describe('Astro ESLint profile', () => {
  it('resolves the Astro parser, TS processor and recommended rules', async () => {
    expect(Array.isArray(overrideConfig)).toBe(true);
    expect(overrideConfig.length).toBeGreaterThan(0);

    const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig });
    const config = await eslint.calculateConfigForFile('x.astro');
    expect(config.languageOptions.parser.parseForESLint).toBe(astroParser.parseForESLint);
    expect(config.languageOptions.parserOptions).toMatchObject({
      project: true,
      extraFileExtensions: ['.astro'],
    });
    expect(config.processor.meta.name).toBe('astro/client-side-ts');
    expect(config.rules['astro/no-conflict-set-directives'][0]).toBeGreaterThan(0);
    expect(config.rules['astro/jsx-a11y/alt-text'][0]).toBeGreaterThan(0);
  });

  it.each(['x.ts', 'x.tsx', 'x.js'])('excludes Astro rules from %s', async (file) => {
    const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig });
    const config = await eslint.calculateConfigForFile(file);
    expect(Object.keys(config.rules).filter((id) => id.startsWith('astro/'))).toEqual([]);
  });

  it('disables type-aware lint and restricts Node imports in virtual client scripts', async () => {
    const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig });
    const config = await eslint.calculateConfigForFile('x.astro/1_1.ts');
    expect(config.languageOptions.parserOptions).toMatchObject({
      projectService: false,
      project: null,
    });
    expect(config.rules['@typescript-eslint/no-floating-promises']).toEqual([0]);
    expect(config.rules['@typescript-eslint/no-restricted-imports']).toMatchObject([
      2,
      {
        paths: expect.arrayContaining([expect.objectContaining({ name: 'fs' })]),
        patterns: expect.arrayContaining([expect.objectContaining({ regex: '^node:' })]),
      },
    ]);
  });

  it('loads and configures Astro in a child with all ESLint peers available', () => {
    const child = probePeerResolution();
    expect(child.error).toBeUndefined();
    expect(child.status, child.stderr).toBe(0);
  });

  it('requires the declared a11y peer even when Astro finds rules through the legacy lookup', () => {
    const child = probePeerResolution(['eslint-plugin-jsx-a11y-x'], true);
    expect(child.error).toBeUndefined();
    expect(child.stdout, child.stderr).toContain('Base config linted successfully');
    expect(child.stdout, child.stderr).toContain(
      'Astro preset has accessibility rules through the legacy lookup',
    );
    expect(child.status, child.stderr).toBe(1);
    expect(child.stderr).toMatch(/AstroA11yPeerError: Install eslint-plugin-jsx-a11y-x/u);
  });

  it('rejects Astro a11y rules backed by the legacy plugin even when the declared peer resolves', () => {
    const legacyA11yStub = `
      module.exports = {
        configs: { recommended: { rules: { 'jsx-a11y/alt-text': 'error' } } },
        rules: {
          'alt-text': {
            meta: { docs: { url: 'https://github.com/jsx-eslint/eslint-plugin-jsx-a11y/blob/main/docs/rules/alt-text.md' } },
            create: () => ({}),
          },
        },
      };
    `;
    const probe = `
      import { createRequire } from 'node:module';

      const profileUrl = import.meta.resolve('@netspan/eslint-config/astro');
      const require = createRequire(profileUrl);
      assert.ok(require.resolve('eslint-plugin-jsx-a11y-x'));

      const { default: upstream } = await import('eslint-plugin-astro');
      const preset = upstream.configs['flat/jsx-a11y-recommended'];
      assert.ok(preset.some(({ rules }) => rules?.['astro/jsx-a11y/alt-text']));
      assert.equal(
        upstream.rules['jsx-a11y/alt-text'].meta.docs.extensionRule.plugin,
        'eslint-plugin-jsx-a11y',
      );

      await assert.rejects(() => import('@netspan/eslint-config/astro'), {
        name: 'AstroA11yPeerError',
        message: /eslint-plugin-astro resolved 'eslint-plugin-jsx-a11y'.*Remove the conflicting jsx-a11y plugin/u,
      });
    `;
    const child = spawnPeerProbe([], probe, { legacyA11yStub });
    expect(child.error).toBeUndefined();
    expect(child.status, child.stderr).toBe(0);
  });

  it.each([
    [['eslint-plugin-astro'], /Cannot find package eslint-plugin-astro.*ERR_MODULE_NOT_FOUND/su],
    [['astro-eslint-parser'], /Cannot find package astro-eslint-parser.*ERR_MODULE_NOT_FOUND/su],
    [
      ['eslint-plugin-jsx-a11y-x', 'eslint-plugin-jsx-a11y'],
      /AstroA11yPeerError: Install eslint-plugin-jsx-a11y-x/u,
    ],
  ])('keeps the base entry working with %j unavailable', (missingPeers, diagnostic) => {
    const child = probePeerResolution(missingPeers);
    expect(child.error).toBeUndefined();
    expect(child.stdout, child.stderr).toContain('Base config linted successfully');
    expect(child.status, child.stderr).toBe(1);
    expect(child.stderr).toMatch(diagnostic);
  });
});

describe('Astro Prettier profile', () => {
  it('loads the Astro parser override in a child with the plugin available', () => {
    const child = probePrettierPeerResolution();
    expect(child.error).toBeUndefined();
    expect(child.status, child.stderr).toBe(0);
  });

  it('keeps the base entry working when the Astro plugin is unavailable', () => {
    const child = probePrettierPeerResolution(['prettier-plugin-astro']);
    expect(child.error).toBeUndefined();
    expect(child.stdout, child.stderr).toContain('Base config formatted successfully');
    expect(child.status, child.stderr).toBe(1);
    expect(child.stderr).toMatch(
      /Cannot find package prettier-plugin-astro.*ERR_MODULE_NOT_FOUND/su,
    );
  });
});
