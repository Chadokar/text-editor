import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const run = (args) => {
  const p = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (p.status !== 0) process.exit(p.status ?? 1);
};
if (!existsSync('node_modules/tsx')) run(['install']);
run(['exec', '--', 'playwright', 'install', 'chromium']);
run(['run', 'build']);
run(['exec', '--', 'tsx', 'apps/server/src/index.ts']);
