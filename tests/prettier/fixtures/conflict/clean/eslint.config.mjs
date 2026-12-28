import { restrictImports } from '@netspan/eslint-config';
import node from '@netspan/eslint-config/node';
import testing from '@netspan/eslint-config/testing';
import typescript from '@netspan/eslint-config/typescript';
import eslintConfigPrettier from 'eslint-config-prettier/flat';

// The TypeScript profile already includes the JavaScript base and import ordering.
export const netspanConfig = [
  ...typescript,
  ...node,
  ...testing,
  ...restrictImports({ files: ['**/sample.{js,ts}'], paths: ['node:child_process'] }),
];

export default [...netspanConfig, eslintConfigPrettier];
