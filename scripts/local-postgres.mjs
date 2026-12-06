import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

const test = process.argv.includes('--test');
const stop = process.argv.includes('--stop');
const bin = process.env.POSTGRES_BIN ?? (process.platform === 'win32' ? 'C:/Program Files/PostgreSQL/17/bin' : '');
const root = resolve('.local', test ? 'postgres-test' : 'postgres');
const data = join(root, 'data');
const port = test ? '55433' : '55432';
const database = test ? 'codesync_test' : 'codesync';
const run = (name, args, quiet = false) => execFileSync(join(bin, name + (process.platform === 'win32' ? '.exe' : '')), args,
  { windowsHide: true, stdio: quiet ? 'pipe' : 'inherit', env: { ...process.env, PGPASSWORD: 'codesync_dev' } });
mkdirSync(root, { recursive: true });
if (stop) { run('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']); process.exit(0); }
if (!existsSync(join(data, 'PG_VERSION'))) {
  const password = join(root, 'password');
  writeFileSync(password, 'codesync_dev\n', { mode: 0o600 });
  run('initdb', ['-D', data, '-U', 'codesync', '--pwfile', password, '--auth=scram-sha-256', '--encoding=UTF8', '--locale=C']);
}
let running = false;
try { run('pg_ctl', ['-D', data, 'status'], true); running = true; } catch { /* own cluster not started */ }
if (!running) run('pg_ctl', ['-D', data, '-l', join(root, 'postgres.log'), '-o', `-h 127.0.0.1 -p ${port}`, '-w', 'start']);
const found = run('psql', ['-h', '127.0.0.1', '-p', port, '-U', 'codesync', '-d', 'postgres', '-Atc', `SELECT 1 FROM pg_database WHERE datname='${database}'`], true).toString().trim();
if (found !== '1') run('createdb', ['-h', '127.0.0.1', '-p', port, '-U', 'codesync', database]);
console.log(`Project PostgreSQL ready on 127.0.0.1:${port}/${database}`);
