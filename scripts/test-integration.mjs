import { execFileSync } from 'node:child_process';
import prepare from './prepare-test-db.mjs';
await prepare();
execFileSync(process.execPath, ['node_modules/jest/bin/jest.js', '--config', 'jest.integration.cjs', '--runInBand'],
  { stdio: 'inherit', env: process.env, windowsHide: true });
