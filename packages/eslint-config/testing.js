import { testingGlobals } from './globals.js';

const testNames = '/^(?:describe|it|suite|test)$/';
const testRoot = `Identifier.object[name=${testNames}]`;
// Inside :has(), every ancestor of the test identifier must be a member expression,
// and every intervening edge must go through its object, never its computed property.
const testMember =
  `MemberExpression:has(${testRoot}:not(:not(MemberExpression) Identifier, ` +
  'MemberExpression > :not(*.object) Identifier))';
const testCall =
  `CallExpression:matches([callee.type="Identifier"][callee.name=${testNames}], ` +
  `:has(> ${testMember}.callee))`;
const skipAlias =
  'CallExpression[callee.type="Identifier"][callee.name=/^(?:xdescribe|xit|xtest)$/]';

function testModifier(name) {
  const property = `:matches([computed=false][property.name="${name}"], [computed=true][property.value="${name}"])`;
  return `${testMember}${property}`;
}

function testOption(name) {
  const key = `:matches([computed=false][key.name="${name}"], [key.type="Literal"][key.value="${name}"])`;
  const literalTrue = '[value.type="Literal"][value.value=type(boolean)][value.value=true]';
  return `${testCall} > ObjectExpression.arguments:nth-child(2) > Property${literalTrue}${key}`;
}

export default [
  {
    name: 'netspan/testing',
    files: ['**/*.{test,spec}.{js,mjs,cjs,ts,tsx,mts,cts}'],
    languageOptions: {
      globals: testingGlobals,
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      // A later no-restricted-syntax options list replaces these selectors.
      'no-restricted-syntax': [
        'error',
        {
          selector: `:matches(${testModifier('only')}, ${testOption('only')})`,
          message: 'Focused tests are disallowed. Remove the focus modifier.',
        },
        {
          selector: `:matches(${testModifier('skip')}, ${testOption('skip')}, ${skipAlias})`,
          message: 'Skipped tests require a reviewed, line-scoped exception.',
        },
      ],
    },
  },
];
