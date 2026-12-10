import { createAuth } from './auth.ts';
import { createServer } from 'node:http';
import { createApp } from './app.ts';
import { attachCollaboration, createSeed } from './collaboration.ts';
import { openStorage } from './storage.ts';

const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');

async function start() {
  const storage = await openStorage();
  const seed = createSeed();
  let document;
  try {
    document = await storage.load(seed);
    // Fail at startup if the account migration has not been applied.
    await storage.database.query('SELECT user_id FROM sessions LIMIT 0');
  }
  catch (error) { document?.destroy(); await storage.close(); throw error; }
  finally { seed.destroy(); }
  const auth = createAuth(storage.database);
  const server = createServer(createApp(auth));
  let stopping = false;
  const collaboration = attachCollaboration(server, {
    auth, document, persist: storage.append, onStorageFailure: () => { void shutdown(true); },
  });
  async function shutdown(failed = false) {
    if (stopping) return;
    stopping = true;
    if (failed) process.exitCode = 1;
    console.log(JSON.stringify({ level: failed ? 'error' : 'info', event: failed ? 'storage_unavailable' : 'server_stopping' }));
    server.close();
    const timeout = setTimeout(() => { server.closeAllConnections(); process.exit(1); }, 10000);
    timeout.unref();
    await collaboration.close();
    await storage.close();
    clearTimeout(timeout);
  }
  storage.onFailure(() => { void shutdown(true); });
  process.once('SIGINT', () => { void shutdown(); });
  process.once('SIGTERM', () => { void shutdown(); });
  server.on('error', () => { void shutdown(true); });
  if (!stopping) server.listen(port, host, () => {
    console.log(JSON.stringify({ level: 'info', event: 'server_started', host, port, storage: 'postgresql' }));
  });
}

start().catch(() => {
  console.error(JSON.stringify({ level: 'error', event: 'startup_failed',
    message: 'Check PostgreSQL, DATABASE_URL, migrations, and whether another backend owns the document.' }));
  process.exitCode = 1;
});
