import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

const fixtures = fileURLToPath(new URL('./fixtures/', import.meta.url));

// svgo is a transitive dependency of the fixture's astro, so resolve it from there.
const astroManifest = realpathSync(join(fixtures, 'site/node_modules/astro/package.json'));
const svgoEntry = createRequire(astroManifest).resolve('svgo');

const version = (packageRoot) =>
  JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')).version;

describe('svgo selector matching under the css-select override', () => {
  it('runs the overridden css-select and patched domutils', () => {
    const svgoRoot = dirname(dirname(svgoEntry));
    const cssSelectRoot = realpathSync(join(dirname(svgoRoot), 'css-select'));
    const domutilsRoot = realpathSync(join(dirname(cssSelectRoot), 'domutils'));

    expect(version(svgoRoot)).toBe('4.1.0');
    expect(version(cssSelectRoot)).toBe('7.0.0');
    expect(version(domutilsRoot)).toBe('4.1.2');
  });

  it('inlines styles onto exactly the elements their selectors match', async () => {
    const { optimize } = await import(pathToFileURL(svgoEntry));
    const source = readFileSync(join(fixtures, 'svgo/selector-inline.svg'), 'utf8');

    const { data } = optimize(source, { plugins: [{ name: 'inlineStyles' }] });

    expect(data).not.toBe(source);
    expect(data).not.toContain('<style');
    // Class, child and sibling selectors match one rect each; the other two stay unstyled.
    expect(data.match(/<rect[^>]*>/gu)).toEqual([
      '<rect width="10" height="10" style="fill:#0099ff"/>',
      '<rect class="nested" x="10" width="10" height="10"/>',
      '<rect x="20" width="10" height="10" style="stroke:#ff6600"/>',
      '<rect class="sibling" x="30" width="10" height="10"/>',
    ]);
  });
});
