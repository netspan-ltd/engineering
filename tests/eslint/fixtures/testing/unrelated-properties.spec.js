import { it, test } from 'vitest';

const options = { only: true, skip: true };
const api = { concurrent: () => {}, skip: () => {}, only: () => {} };
api.concurrent('unrelated call', { only: true, skip: true }, () => it.concurrent('a', () => {}));
api[test.concurrent].only();
api[api[test.concurrent]].skip();
api[test.concurrent].concurrent('unrelated computed chain', { skip: true });
const lookup = (_key) => api;
lookup(test.concurrent).skip();
const only = 'a different key';
it('ordinary options', { only: false, skip: 'true', meta: options }, () => {
  api.skip();
});
it('dynamic key', { [only]: true }, () => {});
it('third argument', () => {}, { skip: true });
test('nested data', { meta: { only: true, skip: true } }, () => {});
