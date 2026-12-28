import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';

export const fixturesDir = fileURLToPath(new URL('./fixtures/', import.meta.url));

export function createESLint(config, { cwd = fixturesDir, fix = false } = {}) {
  return new ESLint({ cwd, fix, overrideConfigFile: true, overrideConfig: config });
}

export async function lintSource(eslint, filePath, source) {
  const results = await eslint.lintText(source, { filePath, warnIgnored: true });
  assert.equal(results.length, 1, `Expected one lint result for ${filePath}`);

  const [result] = results;
  const details = `${filePath}: ${result.messages.map(({ message }) => message).join('\n')}`;
  assert.equal(result.filePath, filePath);
  assert.equal(result.fatalErrorCount, 0, details);
  for (const { fatal, ruleId, message } of result.messages) {
    // Parse, missing-project, and ignored-file diagnostics cannot serve as rule evidence.
    assert.ok(fatal !== true && typeof ruleId === 'string' && ruleId.length > 0, details);
    assert.doesNotMatch(message, /^(?:Definition for rule |Rule .+ was removed and replaced by:)/u);
  }
  return result;
}

export async function lintFixture(eslint, filePath) {
  const source = readFileSync(filePath, 'utf8');
  assert.doesNotMatch(
    source,
    /(?:\/\*|\/\/)\s*eslint\b/u,
    `Rule fixtures must exercise the profile without inline ESLint directives: ${filePath}`,
  );
  const result = await lintSource(eslint, filePath, source);
  assert.equal(result.warningCount, 0, `Expected errors or clean lint in ${filePath}`);
  assert.deepEqual(result.suppressedMessages, [], `Unexpected suppressions in ${filePath}`);
  return result.messages.map(({ ruleId }) => ruleId);
}
