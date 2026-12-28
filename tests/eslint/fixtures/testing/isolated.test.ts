import { expect, it } from 'vitest';

it('isolates state inside the test', () => {
  const state = { count: 0 };
  state.count += 1;
  expect(state.count).toBe(1);
});
