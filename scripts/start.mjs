import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const require = createRequire(import.meta.url);
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Launch the application with npm start.');
const run = (args) => {
  const p = spawnSync(process.execPath, [npmCli, ...args], {
    stdio: 'inherit',
  });
  if (p.status !== 0) process.exit(p.status ?? 1);
};
const signature = createHash('sha256');
for (const file of [
  'package.json',
  'package-lock.json',
  'apps/web/package.json',
  'apps/server/package.json',
  'packages/shared/package.json',
])
  signature.update(readFileSync(file));
const manifest = signature.digest('hex'),
  stamp = '.tools/install-manifest';
const modules = [
  'tsx',
  'react',
  'fastify',
  'sharp',
  'better-sqlite3',
  'playwright',
  'vite',
  'typescript',
];
const missing = modules.some((name) => {
  try {
    require.resolve(name);
    return false;
  } catch {
    return true;
  }
});
if (missing || (existsSync(stamp) && readFileSync(stamp, 'utf8') !== manifest)) run(['ci']);
mkdirSync('.tools', { recursive: true });
writeFileSync(stamp, manifest);
const { chromium } = await import('playwright');
if (!existsSync(chromium.executablePath()))
  run(['exec', '--', 'playwright', 'install', 'chromium']);
run(['run', 'build']);
const server = spawn(process.execPath, ['--import', 'tsx', 'apps/server/src/index.ts'], {
  stdio: 'inherit',
});
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.kill(signal));
server.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
server.on('exit', (code) => {
  process.exitCode = code ?? 0;
});
