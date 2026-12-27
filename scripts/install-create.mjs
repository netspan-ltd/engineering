import { installPnpm } from './install-pnpm.mjs';
process.exitCode = installPnpm({ frozen: false });
