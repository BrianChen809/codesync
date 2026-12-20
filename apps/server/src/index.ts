import { stopRunner } from './runner.ts';
import * as Y from 'yjs';
import { projectApi, permission } from './projects.ts';
import { createAuth } from './auth.ts';
import { createServer } from 'node:http';
import { createApp } from './app.ts';
import { attachCollaboration, createSeed } from './collaboration.ts';
import { openStorage } from './storage.ts';

const host = '127.0.0.1';
const port = Number(process.env.PORT ?? 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');

async function start() {
  const redis = process.env.CODESYNC_REDIS_URL;
  const storage = await openStorage(undefined, 'main', Boolean(redis));
  const seed = createSeed();
  let document;
  try {
    document = await storage.load(seed);
    // Fail at startup if the account migration has not been applied.
    await storage.database.query(
      'SELECT user_id, archived, announced FROM sessions, documents, document_updates LIMIT 0',
    );
  } catch (error) {
    document?.destroy();
    await storage.close();
    throw error;
  } finally {
    seed.destroy();
  }
  const relay = redis ? await (await import('./relay.ts')).createRelay(storage.database, redis) : undefined;
  let commits = 0;
  let connections = 0;
  function metrics() {
    return [
      '# TYPE codesync_websockets gauge',
      'codesync_websockets ' + connections,
      '# TYPE codesync_committed_frames_total counter',
      'codesync_committed_frames_total ' + commits,
      '# TYPE process_resident_memory_bytes gauge',
      'process_resident_memory_bytes ' + process.memoryUsage.rss(),
      '# TYPE process_cpu_seconds_total counter',
      'process_cpu_seconds_total ' + (process.cpuUsage().user + process.cpuUsage().system) / 1e6,
      '',
    ].join('\n');
  }
  function connected(delta: number) {
    connections += delta;
  }
  const persist = async (file: string, update: Uint8Array, account?: string) => {
    const accepted = await storage.append(update, file, account);
    if (accepted !== false) commits++;
    void relay?.flush();
    return accepted;
  };
  const auth = createAuth(storage.database);
  const rooms = new Map<string, Promise<{ project: string; room: ReturnType<typeof attachCollaboration> }>>();
  const projects = projectApi(storage.database, auth, (project, account, changedFile) => {
    for (const [file, pending] of rooms)
      void pending
        .then((entry) => {
          if (entry.project === project && (!changedFile || file === changedFile))
            entry.room.invalidate(account);
        })
        .catch(() => {});
  });
  const server = createServer(createApp(auth, projects, metrics));
  let stopping = false;
  const collaboration = attachCollaboration(server, {
    auth,
    document,
    routed: true,
    connected,
    publish: (bytes) => relay?.presence('main', bytes),
    persist: (update) => persist('main', update),
    onStorageFailure: () => {
      void shutdown(true);
    },
  });
  relay?.add('main', collaboration, storage.loadedThrough);
  async function loadRoom(file: string) {
    const { rows } = await storage.database.query(
      'SELECT project FROM documents WHERE id=$1 AND NOT archived',
      [file],
    );
    if (!rows.length) throw new Error('File missing');
    const doc = new Y.Doc();
    const updates = await storage.database.query(
      'SELECT id,data FROM document_updates WHERE document_id=$1 ORDER BY id',
      [file],
    );
    for (const row of updates.rows) Y.applyUpdate(doc, row.data);
    const room = attachCollaboration(server, {
      auth,
      document: doc,
      file,
      routed: true,
      connected,
      access: (account) => permission(storage.database, account, file),
      publish: (bytes) => relay?.presence(file, bytes),
      persist: (update, account) => persist(file, update, account),
      onStorageFailure: () => {
        void shutdown(true);
      },
    });
    relay?.add(file, room, updates.rows.at(-1)?.id ?? '0');
    return { project: rows[0].project, room };
  }
  server.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    const file = /^\/collaboration\/(main|[a-f0-9-]{36})$/.exec(req.url?.split('?')[0] ?? '')?.[1];
    if (!file || stopping) {
      socket.destroy();
      return;
    }
    if (file === 'main') return collaboration.upgrade(req, socket, head);
    try {
      const session = await auth.read(req);
      if (!session || !(await permission(storage.database, session.user.id, file)) || stopping) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      let entry = rooms.get(file);
      if (!entry) {
        entry = loadRoom(file);
        rooms.set(file, entry);
        void entry.catch(() => rooms.delete(file));
      }
      (await entry).room.upgrade(req, socket, head);
    } catch {
      socket.destroy();
    }
  });
  const sweep = setInterval(() => {
    for (const [file, pending] of rooms)
      void pending
        .then(({ room }) => {
          if (room.idle && rooms.get(file) === pending) {
            relay?.remove(file);
            rooms.delete(file);
            return room.close();
          }
        })
        .catch(() => {});
  }, 30000);
  sweep.unref();
  async function shutdown(failed = false) {
    if (stopping) return;
    stopping = true;
    if (failed) process.exitCode = 1;
    console.log(
      JSON.stringify({
        level: failed ? 'error' : 'info',
        event: failed ? 'storage_unavailable' : 'server_stopping',
      }),
    );
    server.close();
    const timeout = setTimeout(() => {
      server.closeAllConnections();
      process.exit(1);
    }, 10000);
    timeout.unref();
    relay?.close();
    stopRunner();
    clearInterval(sweep);
    await Promise.allSettled([...rooms.values()].map(async (entry) => (await entry).room.close()));
    await collaboration.close();
    await storage.close();
    clearTimeout(timeout);
  }
  storage.onFailure(() => {
    void shutdown(true);
  });
  process.once('SIGINT', () => {
    void shutdown();
  });
  process.once('SIGTERM', () => {
    void shutdown();
  });
  server.on('error', () => {
    void shutdown(true);
  });
  if (!stopping)
    server.listen(port, host, () => {
      console.log(
        JSON.stringify({ level: 'info', event: 'server_started', host, port, storage: 'postgresql' }),
      );
    });
}

start().catch(() => {
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'startup_failed',
      message: 'Check PostgreSQL, DATABASE_URL, migrations, and whether another backend owns the document.',
    }),
  );
  process.exitCode = 1;
});
