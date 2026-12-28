import { describe, it, suite, test } from 'vitest';

describe('skipped', { skip: true }, () => {});
it('skipped', { skip: true }, () => {});
suite('skipped', { skip: true }, () => {});
test('skipped', { skip: true }, () => {});
