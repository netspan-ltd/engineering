import { b } from './b.side.js';
import { format } from 'node:util';
import { defineConfig } from 'vitest/config';
import { basename } from 'node:path';
import { Stats } from 'node:fs';
import { a } from './a.side.js';

export type FileStats = Stats;
export const helpers = { a, b, basename, defineConfig, format };
