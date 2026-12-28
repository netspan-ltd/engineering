import { describe, expect, it } from 'vitest';

describe('workspace config resolution', () => {
  it.each([
    ['@netspan/tsconfig', 'base.json'],
    ['@netspan/tsconfig/base.json', 'base.json'],
    ['@netspan/tsconfig/node.json', 'node.json'],
    ['@netspan/tsconfig/browser.json', 'browser.json'],
  ])('resolves %s to its workspace config', (specifier, filename) => {
    const expected = new URL(`../../packages/tsconfig/${filename}`, import.meta.url).href;
    expect(import.meta.resolve(specifier)).toBe(expected);
  });

  it.each([
    ['@netspan/eslint-config', 'eslint-config'],
    ['@netspan/prettier-config', 'prettier-config'],
  ])('resolves %s to its workspace config', (specifier, pkg) => {
    const expected = new URL(`../../packages/${pkg}/index.js`, import.meta.url).href;
    expect(import.meta.resolve(specifier)).toBe(expected);
  });

  it.each([
    ['@netspan/tsconfg/base.json', 'ERR_MODULE_NOT_FOUND'],
    ['@netspan/tsconfig/does-not-exist.json', 'ERR_PACKAGE_PATH_NOT_EXPORTED'],
  ])('rejects %s with %s', (specifier, code) => {
    expect(() => import.meta.resolve(specifier)).toThrow(expect.objectContaining({ code }));
  });
});
