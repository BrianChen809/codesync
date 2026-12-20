import { execFileSync } from 'node:child_process';
import { createConnection } from 'node:net';

const run = (command, args, capture = false) => execFileSync(command, args, {
  stdio: capture ? 'pipe' : 'inherit', windowsHide: true,
});
const listening = await new Promise(resolve => {
  const socket = createConnection({ host: '127.0.0.1', port: 55432 });
  socket.setTimeout(1500);
  const finish = value => { socket.destroy(); resolve(value); };
  socket.once('connect', () => finish(true));
  socket.once('error', () => finish(false));
  socket.once('timeout', () => finish(false));
});

try {
  run('docker', ['info', '--format', '{{.ServerVersion}}'], true);
  const ownContainer = run('docker', ['compose', 'ps', '--status', 'running', '--quiet', 'postgres'], true).toString().trim();
  if (listening && !ownContainer) {
    console.error('Port 55432 is occupied by another database. Stop here to avoid switching saved data.');
    console.error('For native PostgreSQL, use db:migrate then dev:server. See README for moving existing data to Docker.');
    process.exitCode = 1;
  } else {
    run('docker', ['compose', 'up', '-d', '--wait', 'postgres']);
    try { run('docker', ['image','inspect','node:24-alpine'], true); }
    catch { run('docker',['pull','node:24-alpine']); }
    // setup targets this Compose database; environment overrides must not migrate another DB.
    execFileSync(process.execPath, ['apps/server/src/migrate.ts'], {
      stdio: 'inherit', windowsHide: true,
      env: { ...process.env, DATABASE_URL: 'postgresql://codesync:codesync_dev@127.0.0.1:55432/codesync' },
    });
    console.log('Database ready. Run npm start to open CodeSync at http://127.0.0.1:5173.');
  }
} catch {
  console.error('Setup failed. Open Docker Desktop and wait for the engine to start, then retry npm run setup.');
  console.error('If a container or migration failed, inspect its output above; existing volumes are kept.');
  process.exitCode = 1;
}
