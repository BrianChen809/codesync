import { execFileSync } from 'node:child_process';
import pg from 'pg';

export const testUrl = process.env.TEST_DATABASE_URL ?? 'postgresql://codesync:codesync_dev@127.0.0.1:55433/codesync_test';
export default async function prepare() {
  const url = new URL(testUrl);
  // Never clear the development database. This database belongs exclusively to tests.
  if (!url.pathname.endsWith('_test')) throw new Error('Test database name must end in _test');
  execFileSync(process.execPath, ['apps/server/src/migrate.ts'], {
    env: { ...process.env, DATABASE_URL: testUrl }, windowsHide: true, stdio: 'inherit',
  });
  const client = new pg.Client({ connectionString: testUrl });
  try { await client.connect(); await client.query('TRUNCATE documents, users CASCADE'); }
  finally { await client.end(); }
}
