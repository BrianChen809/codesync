import { spawn, execFileSync } from 'node:child_process';
import { createServer as createBalancer, connect } from 'node:net';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';

const cluster = process.argv.includes('--cluster');
const host = '127.0.0.1';
const workers = new Map();
const ready = new Set();
let web,
  balancer,
  stopped = false,
  next = 0;
async function close(code) {
  if (stopped) return;
  stopped = true;
  balancer?.close();
  for (const server of workers.values()) server.kill('SIGTERM');
  await web?.close();
  process.exitCode = code;
}
process.once('SIGINT', () => void close(0));
process.once('SIGTERM', () => void close(0));

function start(port) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, PORT: String(port) };
    if (cluster) env.CODESYNC_REDIS_URL = 'redis://127.0.0.1:56379';
    const server = spawn(process.execPath, ['apps/server/src/index.ts'], {
      stdio: ['ignore', 'pipe', 'inherit'],
      env,
      windowsHide: true,
    });
    workers.set(port, server);
    server.stdout.on('data', (chunk) => {
      process.stdout.write(chunk);
      if (chunk.toString().includes('server_started')) {
        ready.add(port);
        resolve();
      }
    });
    server.once('error', reject);
    server.once('exit', (code) => {
      workers.delete(port);
      const started = ready.delete(port);
      if (!started) reject(new Error('Backend startup failed on port ' + port));
      if (stopped) return;
      if (!cluster || !workers.size) void close(code ?? 1);
      else if (started) {
        setTimeout(() => {
          if (!stopped) void start(port).catch((error) => console.error(error.message));
        }, 1500);
      }
    });
  });
}
try {
  if (cluster) {
    execFileSync('docker', ['compose', '--profile', 'cluster', 'up', '-d', '--wait', 'redis'], {
      stdio: 'inherit',
      windowsHide: true,
    });
    await Promise.all([start(3011), start(3012)]);
    // Keep a WebSocket on one worker for its lifetime. Reconnects can use either.
    balancer = createBalancer((client) => {
      if (!ready.size) return client.destroy();
      const port = [...ready][next++ % ready.size];
      const upstream = connect({ host, port });
      client.on('error', () => upstream.destroy());
      upstream.on('error', () => client.destroy());
      client.on('close', () => upstream.destroy());
      upstream.on('close', () => client.destroy());
      client.pipe(upstream).pipe(client);
    });
    balancer.on('error', (error) => {
      console.error(error.message);
      void close(1);
    });
    balancer.listen(3001, host);
  } else await start(3001);
  web = await createServer({
    root: fileURLToPath(new URL('../apps/web/', import.meta.url)),
    server: { host },
  });
  if (stopped) await web.close();
  else {
    await web.listen();
    web.printUrls();
  }
} catch (error) {
  console.error(error.message);
  await close(1);
}
