import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';

// Each run starts with an empty library so earlier documents cannot affect assertions.
rmSync(resolve('.tools/e2e'), { recursive: true, force: true });
const result = spawnSync(
  process.execPath,
  [
    '--import',
    'tsx',
    resolve('node_modules/@playwright/test/cli.js'),
    'test',
    ...process.argv.slice(2),
  ],
  {
    stdio: 'inherit',
    env: { ...process.env, PW_DISABLE_TS_ESM: '1' },
  },
);
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
