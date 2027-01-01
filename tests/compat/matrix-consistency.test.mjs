import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

import { expect, it } from 'vitest';
import { parse } from 'yaml';

const tupleName = ({ runner, node }) => `${runner} / Node ${node}`;
const sortedPackageManagers = (pms) => [...new Set(pms)].sort();
const devNode = readFileSync(new URL('../../.nvmrc', import.meta.url), 'utf8').trim();
const smokeCommand = /^[ \t]*node[ \t]+scripts\/consumer-smoke\.mjs[ \t]/m;
const smokeInvocation =
  /^node[ \t]+scripts\/consumer-smoke\.mjs[ \t]+--artifacts[ \t]+tarballs[ \t]+--pm[ \t]+(npm|pnpm)[ \t]+--example[ \t]+(node|astro|both)$/;
const digestCommand = /^\s*verifyArtifactDigests\(['"]tarballs['"]\);?\s*$/m;

function isGatedRun(step) {
  return (
    typeof step.run === 'string' &&
    step.if !== false &&
    !/^\s*(?:false|\$\{\{\s*false\s*\}\})\s*$/.test(step.if) &&
    !step['continue-on-error'] &&
    !/\|\|\s*true\b/.test(step.run)
  );
}

function indexLegs(legs, source) {
  const byTuple = new Map();
  for (const leg of legs) {
    const tuple = tupleName(leg);
    if (byTuple.has(tuple)) throw new Error(`Duplicate tuple in ${source}: ${tuple}`);
    byTuple.set(tuple, { ...leg, pms: sortedPackageManagers(leg.pms) });
  }
  return byTuple;
}

export function checkMatrixConsistency(workflowLegs, docLegs) {
  const workflow = indexLegs(workflowLegs, 'compatibility.yml');
  const docs = indexLegs(docLegs, 'COMPATIBILITY.md');
  const missingFromDocs = [...workflow.keys()].filter((tuple) => !docs.has(tuple));
  const missingFromWorkflow = [...docs.keys()].filter((tuple) => !workflow.has(tuple));
  const missingTuples = [
    ...missingFromDocs.map((tuple) => `Missing from COMPATIBILITY.md: ${tuple}`),
    ...missingFromWorkflow.map((tuple) => `Missing from compatibility.yml: ${tuple}`),
  ];
  if (missingTuples.length) throw new Error(missingTuples.join('\n'));

  for (const [tuple, leg] of workflow) {
    const doc = docs.get(tuple);
    for (const field of ['pms', 'example', 'repoSuite', 'typescript']) {
      if (!isDeepStrictEqual(leg[field], doc[field])) {
        throw new Error(
          `${tuple} differs on ${field} (workflow: ${leg[field]}, docs: ${doc[field]})`,
        );
      }
    }
  }
  return [...workflow.values()];
}

function matrixValue(value, tuple) {
  const field = /^\$\{\{\s*matrix\.(node|typescript)\s*\}\}$/.exec(value)?.[1];
  return field ? tuple[field] : value;
}

function isFalsyCondition(condition) {
  if (typeof condition !== 'string') return condition !== undefined && !condition;
  const literal = condition
    .trim()
    .replace(/^\$\{\{([\s\S]*)\}\}$/, '$1')
    .trim();
  return /^(?:false|null|''|"")$/i.test(literal) || Number(literal) === 0;
}

function checkConsumerWiring(jobId, runner, tuple, env, setupNode) {
  const { name, node } = tuple;
  const leg = `${name ?? jobId} (${tupleName({ runner, node })})`;
  const envNode = matrixValue(env?.NETSPAN_CONSUMER_NODE, tuple);
  if (envNode !== node) {
    throw new Error(`${leg} must set NETSPAN_CONSUMER_NODE to ${node}, got ${envNode}`);
  }

  const setupVersion = setupNode?.['node-version'];
  const setupFile = setupNode?.['node-version-file'];
  const setupPin =
    setupVersion === undefined && setupFile === '.nvmrc'
      ? devNode
      : matrixValue(setupVersion, tuple);
  if (setupPin !== node) {
    throw new Error(`${leg} must pin setup-node to ${node}, got ${setupPin ?? setupFile}`);
  }

  const typescript = matrixValue(env?.NETSPAN_CONSUMER_TYPESCRIPT, tuple);
  const expectedTypescript = name === 'Lmin' ? '5.9.3' : '';
  if ((typescript ?? '') !== expectedTypescript) {
    throw new Error(
      `${leg} must set NETSPAN_CONSUMER_TYPESCRIPT to ${expectedTypescript || 'empty'}, got ${typescript}`,
    );
  }
  return typescript || undefined;
}

function readWorkflowLegs(workflow) {
  return Object.entries(workflow.jobs).flatMap(([jobId, job]) => {
    if (jobId === 'pack') return [];

    if (isFalsyCondition(job.if)) throw new Error(`${jobId} has a falsy job condition`);
    if (/^\s*(?:true|\$\{\{\s*true\s*\}\})\s*$/i.test(job['continue-on-error'])) {
      throw new Error(`${jobId} must not allow job failures`);
    }

    const runner = job['runs-on'];
    const matrix = job.strategy?.matrix;
    const tuples =
      jobId === 'L26'
        ? [{ node: devNode }]
        : (matrix?.include ?? matrix?.node?.map((node) => ({ node })));
    if (!tuples?.length) throw new Error(`${runner} / ${jobId} has no consume tuples`);

    const setupNode = job.steps.find(({ uses }) => uses?.startsWith('actions/setup-node@'))?.with;
    const runs = job.steps.flatMap(({ run }) => run?.split('\n') ?? []);
    const smokeRuns = [];
    for (const step of job.steps.filter(({ run }) => smokeCommand.test(run))) {
      const invocation = smokeInvocation.exec(step.run.trim());
      if (!invocation) throw new Error(`${jobId} must run each consumer smoke command on its own`);
      if (isGatedRun(step)) smokeRuns.push(invocation);
    }
    const verifiesDigests = job.steps.some(
      (step) => isGatedRun(step) && digestCommand.test(step.run),
    );
    const pms = smokeRuns.map(([, pm]) => pm);
    const examples = new Set(smokeRuns.map(([, , example]) => example));
    const [example] = examples;
    const repoSuite = runs.some((run) =>
      /^\s*(?:pnpm|npm)\s+run\s+verify:foundation(?:\s|$)/.test(run),
    );

    return tuples.map((tuple) => {
      const { node } = tuple;
      const leg = tupleName({ runner, node });
      if (
        matrix?.exclude?.some((rule) =>
          Object.entries(rule).every(([field, value]) => isDeepStrictEqual(tuple[field], value)),
        )
      ) {
        throw new Error(`${jobId} excludes declared consume leg ${leg}`);
      }
      const typescript = checkConsumerWiring(jobId, runner, tuple, job.env, setupNode);
      if (!smokeRuns.length) throw new Error(`${leg} must run a gated consumer smoke step`);
      if (!verifiesDigests) throw new Error(`${leg} must verify downloaded tarball digests`);
      if (examples.size !== 1) {
        throw new Error(
          `${leg} must specify a package manager and the same example scope in every consumer smoke step`,
        );
      }
      return { runner, node, pms: sortedPackageManagers(pms), example, repoSuite, typescript };
    });
  });
}

function readDocLegs(markdown) {
  const columns = [
    'Leg',
    'Runner',
    'Node',
    'Package managers',
    'Example',
    'Repository suite',
    'TypeScript',
  ];
  const cells = (row) =>
    row
      .trim()
      .split('|')
      .slice(1, -1)
      .map((cell) => cell.trim());
  const lines = markdown.split(/\r?\n/);
  const header = lines.findIndex((line) => isDeepStrictEqual(cells(line), columns));
  if (header === -1) throw new Error('Missing compatibility leg table in COMPATIBILITY.md');

  const legs = [];
  for (const row of lines.slice(header + 2)) {
    if (!row.trim().startsWith('|')) break;
    const values = cells(row);
    const [, runner, node, packageManagers, example, repositorySuite, typeScriptCell] = values;
    const typescript = typeScriptCell?.match(/^(\d+\.\d+\.\d+) \(floor\)$/)?.[1];
    if (
      values.length !== columns.length ||
      !['both', 'node'].includes(example) ||
      !['yes (verify:foundation)', 'no'].includes(repositorySuite) ||
      (typeScriptCell !== 'default (6.0.3)' && !typescript)
    ) {
      throw new Error(`Invalid COMPATIBILITY.md row for ${tupleName({ runner, node })}`);
    }
    legs.push({
      runner,
      node,
      pms: packageManagers.split(',').map((pm) => pm.trim()),
      example,
      repoSuite: repositorySuite === 'yes (verify:foundation)',
      typescript,
    });
  }
  return legs;
}

const workflow = parse(
  readFileSync(new URL('../../.github/workflows/compatibility.yml', import.meta.url), 'utf8'),
);
const markdown = readFileSync(new URL('../../docs/COMPATIBILITY.md', import.meta.url), 'utf8');
const workflowLegs = readWorkflowLegs(workflow);
const docLegs = readDocLegs(markdown);

it('matches the approved repository-suite and consumer verification matrix', () => {
  const expectedLegs = [
    ['ubuntu-26.04', devNode, 'both', true],
    ['ubuntu-26.04', '24.24.0', 'both'],
    ['ubuntu-26.04', '22.24.0', 'both'],
    ['ubuntu-26.04', '22.23.4', 'both', false, '5.9.3'],
    ['macos-26', '26.15.1', 'node'],
    ['macos-26', '24.24.0', 'node'],
    ['macos-26', '22.24.0', 'node'],
    ['windows-2025', '26.15.1', 'node'],
    ['windows-2025', '24.24.0', 'node'],
    ['windows-2025', '22.24.0', 'node'],
  ].map(([runner, node, example, repoSuite = false, typescript]) => ({
    runner,
    node,
    pms: ['npm', 'pnpm'],
    example,
    repoSuite,
    typescript,
  }));

  expect(checkMatrixConsistency(workflowLegs, docLegs)).toEqual(expectedLegs);
});

it('declares a ref-scoped compatibility concurrency group', () => {
  expect(workflow.concurrency ?? {}).toMatchObject({
    group: expect.stringMatching(/^compatibility-\$\{\{\s*github\.ref\s*\}\}/),
    'cancel-in-progress': true,
  });
});

it('rejects a missing Lmin TypeScript override in the workflow', () => {
  const changedWorkflow = structuredClone(workflow);
  delete changedWorkflow.jobs['linux-consumer'].env.NETSPAN_CONSUMER_TYPESCRIPT;

  expect(() => readWorkflowLegs(changedWorkflow)).toThrow(/Lmin.*NETSPAN_CONSUMER_TYPESCRIPT/);
});

it('rejects a wrong consumer Node override in the workflow', () => {
  const changedWorkflow = structuredClone(workflow);
  changedWorkflow.jobs['linux-consumer'].env.NETSPAN_CONSUMER_NODE = '22.24.0';

  expect(() => readWorkflowLegs(changedWorkflow)).toThrow(/L24.*NETSPAN_CONSUMER_NODE/);
});

it('rejects a wrong setup-node pin in the workflow', () => {
  const changedWorkflow = structuredClone(workflow);
  const setupNode = changedWorkflow.jobs.L26.steps.find(({ uses }) =>
    uses?.startsWith('actions/setup-node@'),
  );
  setupNode.with['node-version'] = '22.24.0';

  expect(() => readWorkflowLegs(changedWorkflow)).toThrow(/L26.*setup-node/);
});

it.each([
  ['if: false', (step) => ({ ...step, if: false })],
  ['continue-on-error', (step) => ({ ...step, 'continue-on-error': true })],
])('rejects smoke steps disabled or allowed to fail via %s', (_case, disable) => {
  const changedWorkflow = structuredClone(workflow);
  const job = changedWorkflow.jobs.L26;
  job.steps = job.steps.map((step) => (smokeCommand.test(step.run) ? disable(step) : step));

  expect(() => readWorkflowLegs(changedWorkflow)).toThrow(/must run a gated consumer smoke step/);
});

it.each([false, null, 0, '', '${{ false }}', '${{ -0 }}', "${{ '' }}"])(
  'rejects a falsy consume job condition (%j)',
  (condition) => {
    const changedWorkflow = structuredClone(workflow);
    changedWorkflow.jobs.L26.if = condition;

    expect(() => readWorkflowLegs(changedWorkflow)).toThrow(/L26 has a falsy job condition/);
  },
);

it.each([true, '${{ true }}'])(
  'rejects job-level continue-on-error on a consume job (%j)',
  (allowFailure) => {
    const changedWorkflow = structuredClone(workflow);
    changedWorkflow.jobs.L26['continue-on-error'] = allowFailure;

    expect(() => readWorkflowLegs(changedWorkflow)).toThrow(/L26 must not allow job failures/);
  },
);

it('rejects a matrix exclusion matching a declared consume leg', () => {
  const changedWorkflow = structuredClone(workflow);
  changedWorkflow.jobs['macos-smoke'].strategy.matrix.exclude = [{ node: '24.24.0' }];

  expect(() => readWorkflowLegs(changedWorkflow)).toThrow(
    /macos-smoke excludes declared consume leg macos-26 \/ Node 24\.24\.0/,
  );
});

it.each([' || true', ' || echo failed', ' || exit 0', ';', ' && echo done', '\nexit 0'])(
  'rejects a consumer smoke command with a trailing %j',
  (tail) => {
    const changedWorkflow = structuredClone(workflow);
    const step = changedWorkflow.jobs.L26.steps.find(({ run }) => smokeCommand.test(run));
    step.run += tail;

    expect(() => readWorkflowLegs(changedWorkflow)).toThrow(
      /L26 must run each consumer smoke command on its own/,
    );
  },
);

it('rejects a missing digest verification step', () => {
  const changedWorkflow = structuredClone(workflow);
  const job = changedWorkflow.jobs['windows-smoke'];
  job.steps = job.steps.filter(({ run }) => !digestCommand.test(run));

  expect(() => readWorkflowLegs(changedWorkflow)).toThrow(
    /windows-2025.*must verify downloaded tarball digests/,
  );
});

it('documents the verification scope and planned release wiring', () => {
  const prose = markdown.replace(/\s+/g, ' ');
  expect(prose).toContain('runs only on the dev-pin leg L26');
  expect(prose).toContain(
    'Every leg performs published-package consumer verification against the packed tarballs',
  );
  expect(prose).toContain('Astro consumer coverage is claimed only on the Ubuntu legs');
  expect(prose).toContain('The macOS and Windows legs run only the Node example.');
  expect(prose).toContain(
    'The full compatibility matrix runs on path-filtered pull requests and on `workflow_dispatch`.',
  );
  expect(prose).toContain(
    'It is also exposed via `workflow_call` so a release workflow can require it as a gate.',
  );
  expect(prose).toContain(
    'Release wiring is deferred to E06, and no release workflow calls the matrix yet.',
  );
  expect(prose).toContain(
    'Each tuple is claimed as verified only after an actual hosted run on that tuple.',
  );
  expect(prose).toContain('The E05 hosted matrix has completed on every listed tuple');
});

it.each([
  ['a changed Node pin', 'ubuntu-26.04', '24.24.0', { node: '24.24.1' }],
  ['a missing package manager', 'ubuntu-26.04', '22.24.0', { pms: ['pnpm'] }],
  ['missing Ubuntu Astro coverage', 'ubuntu-26.04', devNode, { example: 'node' }],
  ['an extra macOS Astro claim', 'macos-26', '26.15.1', { example: 'both' }],
])('rejects %s with a tuple diagnostic', (_case, runner, node, change) => {
  const changedDocs = docLegs.map((leg) =>
    leg.runner === runner && leg.node === node ? { ...leg, ...change } : leg,
  );
  expect(() => checkMatrixConsistency(workflowLegs, changedDocs)).toThrow(
    tupleName({ runner, node }),
  );
});
