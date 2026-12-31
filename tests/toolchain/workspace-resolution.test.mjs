import { describe, expect, it } from 'vitest';

describe('workspace config resolution', () => {
  it.each([
    ['@netspan/tsconfig', 'base.json'],
    ['@netspan/tsconfig/base.json', 'base.json'],
    ['@netspan/tsconfig/node.json', 'node.json'],
    ['@netspan/tsconfig/browser.json', 'browser.json'],
    ['@netspan/tsconfig/astro.json', 'astro.json'],
  ])('resolves %s to its workspace config', (specifier, filename) => {
    const expected = new URL(`../../packages/tsconfig/${filename}`, import.meta.url).href;
    expect(import.meta.resolve(specifier)).toBe(expected);
  });

  it.each([
    ['@netspan/eslint-config', 'eslint-config', 'index.js'],
    ['@netspan/eslint-config/astro', 'eslint-config', 'astro.js'],
    ['@netspan/prettier-config', 'prettier-config', 'index.js'],
    ['@netspan/prettier-config/astro', 'prettier-config', 'astro.js'],
  ])('resolves %s to its workspace config', (specifier, pkg, filename) => {
    const expected = new URL(`../../packages/${pkg}/${filename}`, import.meta.url).href;
    expect(import.meta.resolve(specifier)).toBe(expected);
  });

  it.each([
    ['@netspan/tsconfg/base.json', 'ERR_MODULE_NOT_FOUND'],
    ['@netspan/tsconfig/does-not-exist.json', 'ERR_PACKAGE_PATH_NOT_EXPORTED'],
    ['@netspan/tsconfig/astro-does-not-exist.json', 'ERR_PACKAGE_PATH_NOT_EXPORTED'],
  ])('rejects %s with %s', (specifier, code) => {
    expect(() => import.meta.resolve(specifier)).toThrow(expect.objectContaining({ code }));
  });
});
