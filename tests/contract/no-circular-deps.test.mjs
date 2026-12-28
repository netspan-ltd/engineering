import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';

const dependencyFields = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];
const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
const configPackages = ['eslint-config', 'prettier-config', 'tsconfig'];
const root = JSON.parse(read('package.json'));
const manifests = [
  root,
  ...configPackages.map((name) => JSON.parse(read(`packages/${name}/package.json`))),
];

function cycleIn(graph) {
  const completed = new Set();
  const active = new Set();

  function visit(name) {
    if (active.has(name)) return [...active, name].join(' → ');
    if (completed.has(name)) return undefined;

    active.add(name);
    for (const dependency of graph.get(name)) {
      const cycle = visit(dependency);
      if (cycle) return cycle;
    }
    active.delete(name);
    completed.add(name);
    return undefined;
  }

  for (const name of graph.keys()) {
    const cycle = visit(name);
    if (cycle) return cycle;
  }
  return undefined;
}

function dogfoodGraph() {
  const graph = new Map(manifests.map(({ name }) => [name, new Set()]));
  for (const manifest of manifests) {
    for (const field of dependencyFields) {
      for (const dependency of Object.keys(manifest[field] ?? {})) {
        if (graph.has(dependency)) graph.get(manifest.name).add(dependency);
      }
    }
  }

  const consumed = new Set();
  for (const file of ['eslint.config.mjs', 'prettier.config.mjs']) {
    // The dogfood modules use static imports and re-exports from package subpaths.
    for (const [, name] of read(file).matchAll(
      /\b(?:from|import)\s+['"](@netspan\/[^/'"]+)(?:\/[^'"]+)?['"]/gu,
    )) {
      consumed.add(name);
    }
  }
  const tsconfig = JSON.parse(read('tsconfig.json'));
  consumed.add(tsconfig.extends.split('/').slice(0, 2).join('/'));

  expect(consumed).toEqual(new Set(manifests.slice(1).map(({ name }) => name)));
  for (const name of consumed) {
    expect(graph.get(root.name).has(name), `Root must declare ${name}`).toBe(true);
  }
  return graph;
}

it('the repository consumes its three config packages without a workspace cycle', () => {
  expect(cycleIn(dogfoodGraph())).toBeUndefined();
});

it('detects a config package depending back on its dogfood consumer', () => {
  const graph = dogfoodGraph();
  graph.get('@netspan/eslint-config').add(root.name);
  expect(cycleIn(graph)).toBe(`${root.name} → @netspan/eslint-config → ${root.name}`);
});
