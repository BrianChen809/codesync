import { execFileSync } from 'node:child_process';
import prepare from './prepare-test-db.mjs';
const benchmark = process.argv.includes('--benchmark');
if (benchmark) {
  execFileSync('docker', ['compose', '--profile', 'cluster', 'up', '-d', '--wait', 'redis'], {
    stdio: 'inherit',
    windowsHide: true,
  });
  process.env.CODESYNC_BENCH = '1';
}
await prepare();
execFileSync(
  process.execPath,
  [
    'node_modules/jest/bin/jest.js',
    '--config',
    'jest.integration.cjs',
    '--runInBand',
    ...(benchmark ? ['--testNamePattern=local relay benchmark', 'persistence.test.ts'] : []),
  ],
  { stdio: 'inherit', env: process.env, windowsHide: true },
);
