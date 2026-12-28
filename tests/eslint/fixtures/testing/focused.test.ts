import { describe, it } from 'vitest';

describe['only']('a focused suite', () => {});
it.concurrent.only.each([1])('a focused case %i', () => {});
