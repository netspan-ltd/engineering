import { it } from 'vitest';

it.concurrent.sequential.only('focused', () => {});
it.concurrent.sequential['skip']('skipped', () => {});
it.concurrent('focused', { 'only': true }, () => {});
it.concurrent.sequential('skipped', { ['skip']: true }, () => {});
