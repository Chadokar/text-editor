import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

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
