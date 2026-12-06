import { execFileSync } from 'node:child_process';
import prepare from './prepare-test-db.mjs';

// Prepare before Playwright starts its backend, not in globalSetup (which runs later).
await prepare();
execFileSync(process.execPath, ['node_modules/@playwright/test/cli.js', 'test', ...process.argv.slice(2)],
  { stdio: 'inherit', env: process.env, windowsHide: true });
