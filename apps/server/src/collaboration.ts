import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import * as Y from 'yjs';
import * as sync from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { documentName, initialCode, messageSaveCheckpoint, messageSaved } from '@codesync/protocol';
import { createPresence } from './presence.ts';
import type { Auth, Session } from './auth.ts';

const messageSync = 0;
const allowedOrigins = new Set(
  process.env.FRONTEND_ORIGIN
    ? [process.env.FRONTEND_ORIGIN]
    : ['http://127.0.0.1:5173', 'http://localhost:5173'],
);

export function createSeed() {
  const doc = new Y.Doc();
  // Give the immutable starter update a stable identity across process restarts.
  // Otherwise a reconnecting client would merge two independently inserted samples.
  // Reserve this ID for this exact template; change it if the template changes.
  const seed = new Y.Doc();
  seed.clientID = 2147483646;
  seed.getText('code').insert(0, initialCode);
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(seed));
  seed.destroy();
  return doc;
}

interface CollaborationOptions {
  auth?: Auth;
  file?: string;
  publish?: (bytes: Uint8Array) => void;
  routed?: boolean;
  connected?: (delta: number) => void;
  access?: (account: string) => Promise<string | undefined>;
  heartbeatIntervalMs?: number;
  document?: Y.Doc;
  persist?: (update: Uint8Array, account?: string) => Promise<void | boolean>;
  onStorageFailure?: () => void;
}

export function attachCollaboration(
  server: Server,
  {
    heartbeatIntervalMs = 30000,
    document,
    persist,
    onStorageFailure,
    auth,
    routed,
    connected,
    file = documentName,
    access,
    publish,
  }: CollaborationOptions = {},
) {
  const doc = document ?? createSeed();
  let stopped = false;
  let queue = Promise.resolve();
  let pending = 0;
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });
  const presence = createPresence(doc, sockets, publish);
  const alive = new Set<WebSocket>();
  const sessions = new Map<WebSocket, Session>();
  const expiryTimers = new Map<WebSocket, ReturnType<typeof setTimeout>>();
  const stopRevocations = auth?.onRevoked((id) => {
    for (const [client, session] of sessions) if (session.id === id) client.close(4001, 'Session ended');
  });
  let revision = 0;
  const viewers = new Set<WebSocket>();
  let pendingUpgrades = 0;

  // Retain the document until the server stops, even with no connected browsers.
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    const reply = encoding.createEncoder();
    encoding.writeVarUint(reply, messageSync);
    sync.writeUpdate(reply, update);
    const payload = encoding.toUint8Array(reply);
    for (const client of sockets.clients) {
      if (client !== origin && client.readyState === WebSocket.OPEN) {
        if (client.bufferedAmount > 1024 * 1024) client.close(1013, 'Client too slow');
        else client.send(payload);
      }
    }
  });

  const upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    if (request.url?.split('?')[0] !== `/collaboration/${file}`) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return;
    }
    if (request.headers.origin && !allowedOrigins.has(request.headers.origin)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    if (stopped || sockets.clients.size >= 16) {
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    if (pendingUpgrades >= 16) {
      socket.destroy();
      return;
    }
    pendingUpgrades++;
    void (async () => {
      try {
        const before = revision;
        const generation = auth?.generation();
        const session = auth ? await auth.read(request) : null;
        // A logout may complete while the asynchronous lookup is in flight.
        if (auth && (!session || auth.generation() !== generation)) {
          socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
          return;
        }
        const role = access && session ? await access(session.user.id) : 'editor';
        if (!role || before !== revision || auth?.generation() !== generation) {
          socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
          return;
        }
        if (socket.destroyed || stopped) {
          socket.destroy();
          return;
        }
        if (sockets.clients.size >= 16) {
          socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
          return;
        }
        sockets.handleUpgrade(request, socket, head, (client) => {
          if (role === 'viewer') viewers.add(client);
          if (session) {
            sessions.set(client, session);
            const timer = setTimeout(
              () => client.close(4001, 'Session expired'),
              Math.max(0, session.expiresAt - Date.now()),
            );
            timer.unref();
            expiryTimers.set(client, timer);
          }
          sockets.emit('connection', client);
        });
      } catch {
        socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      } finally {
        pendingUpgrades--;
      }
    })();
  };
  if (!routed) server.on('upgrade', upgrade);

  sockets.on('connection', (client: WebSocket) => {
    connected?.(1);
    alive.add(client);
    client.on('pong', () => alive.add(client));
    client.on('error', () => client.terminate());
    client.on('close', () => {
      connected?.(-1);
      viewers.delete(client);
      alive.delete(client);
      presence.remove(client);
      sessions.delete(client);
      clearTimeout(expiryTimers.get(client));
      expiryTimers.delete(client);
    });
    client.on('message', (data, binary) => {
      if (!binary) {
        client.close(1003, 'Binary messages required');
        return;
      }
      if (stopped || pending >= 128) {
        client.close(1013, 'Server busy');
        return;
      }
      pending++;
      // Preserve frame order, including save barriers, across asynchronous commits.
      queue = queue
        .then(async () => {
          if (stopped || client.readyState !== WebSocket.OPEN) return;
          if (auth) {
            try {
              const session = sessions.get(client);
              if (!session || !(await auth.lookup(session.id))) {
                client.close(4001, 'Session ended');
                return;
              }
              if (access) {
                const role = await access(session.user.id);
                if (!role || (role === 'viewer') !== viewers.has(client)) {
                  client.close(4003, 'Access changed');
                  return;
                }
              }
              if (client.readyState !== WebSocket.OPEN) return;
            } catch {
              client.close(1011, 'Session check unavailable');
              return;
            }
          }
          let update: Uint8Array | undefined;
          try {
            const decoder = decoding.createDecoder(new Uint8Array(data as Buffer));
            const type = decoding.readVarUint(decoder);
            if (type === 1) {
              presence.receive(client, decoding.readVarUint8Array(decoder));
              return;
            }
            if (type === 3) {
              presence.sendCurrent(client);
              return;
            }
            const reply = encoding.createEncoder();
            if (type === messageSaveCheckpoint) {
              encoding.writeVarUint(reply, messageSaved);
              encoding.writeVarUint(reply, decoding.readVarUint(decoder));
              if (client.readyState === WebSocket.OPEN) client.send(encoding.toUint8Array(reply));
              return;
            }
            if (type !== messageSync) throw new Error('Unsupported message');
            const subtype = decoding.readVarUint(decoder);
            if (subtype === sync.messageYjsSyncStep1) {
              encoding.writeVarUint(reply, messageSync);
              sync.writeSyncStep2(reply, doc, decoding.readVarUint8Array(decoder));
              client.send(encoding.toUint8Array(reply));
              return;
            }
            if (subtype !== sync.messageYjsSyncStep2 && subtype !== sync.messageYjsUpdate)
              throw new Error('Unsupported sync');
            if (viewers.has(client)) {
              if (subtype === sync.messageYjsUpdate) client.close(4003, 'Read only');
              return;
            }
            update = decoding.readVarUint8Array(decoder);
            // Validate without changing the live document or broadcasting uncommitted edits.
            const trial = new Y.Doc();
            try {
              Y.applyUpdate(trial, Y.encodeStateAsUpdate(doc));
              Y.applyUpdate(trial, update);
            } finally {
              trial.destroy();
            }
          } catch {
            client.close(1008, 'Invalid synchronization message');
            return;
          }
          try {
            if (persist && (await persist(update, sessions.get(client)?.user.id)) === false) {
              client.close(4003, 'Access changed');
              return;
            }
            Y.applyUpdate(doc, update, client);
          } catch {
            stopped = true;
            for (const socket of sockets.clients) socket.close(1011, 'Storage unavailable');
            onStorageFailure?.();
          }
        })
        .finally(() => {
          pending--;
        });
    });
    const greeting = encoding.createEncoder();
    encoding.writeVarUint(greeting, messageSync);
    sync.writeSyncStep1(greeting, doc);
    client.send(encoding.toUint8Array(greeting));
    presence.sendCurrent(client);
  });

  const heartbeat = setInterval(() => {
    for (const client of sockets.clients) {
      if (!alive.delete(client)) client.terminate();
      else client.ping();
    }
  }, heartbeatIntervalMs);
  heartbeat.unref();

  return {
    upgrade,
    publishLocal: presence.publishLocal,
    receivePresence(bytes: Uint8Array) {
      if (!stopped) presence.remote(bytes);
    },
    async recheck() {
      if (!auth || stopped) return;
      await Promise.all(
        [...sessions.entries()].map(async ([socket, session]) => {
          if (!(await auth.lookup(session.id))) socket.close(4001, 'Session ended');
          else if (access) {
            const role = await access(session.user.id);
            if (!role || (role === 'viewer') !== viewers.has(socket)) socket.close(4003, 'Access changed');
          }
        }),
      );
    },
    merge(bytes: Uint8Array) {
      if (!stopped) Y.applyUpdate(doc, bytes);
    },
    get idle() {
      return !pending && !pendingUpgrades && !sockets.clients.size;
    },
    invalidate(account?: string) {
      revision++;
      for (const [client, session] of sessions) {
        if (!account || session.user.id === account) client.close(4003, 'Workspace updated');
      }
    },
    async close() {
      stopped = true;
      server.off('upgrade', upgrade);
      clearInterval(heartbeat);
      stopRevocations?.();
      for (const timer of expiryTimers.values()) clearTimeout(timer);
      for (const client of sockets.clients) client.terminate();
      sockets.close();
      await queue;
      presence.destroy();
      doc.destroy();
    },
  };
}
