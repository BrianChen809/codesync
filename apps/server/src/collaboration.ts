import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import * as Y from 'yjs';
import * as sync from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { documentName, initialCode, messageSaveCheckpoint, messageSaved } from '@codesync/protocol';
import { createPresence } from './presence.ts';

const messageSync = 0;
const allowedOrigins = new Set(process.env.FRONTEND_ORIGIN
  ? [process.env.FRONTEND_ORIGIN]
  : ['http://127.0.0.1:5173', 'http://localhost:5173']);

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
  heartbeatIntervalMs?: number;
  document?: Y.Doc;
  persist?: (update: Uint8Array) => Promise<void>;
  onStorageFailure?: () => void;
}

export function attachCollaboration(server: Server, { heartbeatIntervalMs = 30000, document, persist, onStorageFailure }: CollaborationOptions = {}) {
  const doc = document ?? createSeed();
  let stopped = false;
  let queue = Promise.resolve();
  let pending = 0;
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  const presence = createPresence(doc, sockets);
  const alive = new Set<WebSocket>();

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
    if (request.url?.split('?')[0] !== `/collaboration/${documentName}`) {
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
    sockets.handleUpgrade(request, socket, head, (client) => sockets.emit('connection', client));
  };
  server.on('upgrade', upgrade);

  sockets.on('connection', (client: WebSocket) => {
    alive.add(client);
    client.on('pong', () => alive.add(client));
    client.on('error', () => client.terminate());
    client.on('close', () => { alive.delete(client); presence.remove(client); });
    client.on('message', (data, binary) => {
      if (!binary) { client.close(1003, 'Binary messages required'); return; }
      if (stopped || pending >= 128) { client.close(1013, 'Server busy'); return; }
      pending++;
      // Preserve frame order, including save barriers, across asynchronous commits.
      queue = queue.then(async () => {
        if (stopped || client.readyState !== WebSocket.OPEN) return;
        let update: Uint8Array | undefined;
        try {
          const decoder = decoding.createDecoder(new Uint8Array(data as Buffer));
          const type = decoding.readVarUint(decoder);
          if (type === 1) { presence.receive(client, decoding.readVarUint8Array(decoder)); return; }
          if (type === 3) { presence.sendCurrent(client); return; }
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
          if (subtype !== sync.messageYjsSyncStep2 && subtype !== sync.messageYjsUpdate) throw new Error('Unsupported sync');
          update = decoding.readVarUint8Array(decoder);
          // Validate without changing the live document or broadcasting uncommitted edits.
          const trial = new Y.Doc();
          try { Y.applyUpdate(trial, Y.encodeStateAsUpdate(doc)); Y.applyUpdate(trial, update); }
          finally { trial.destroy(); }
        } catch { client.close(1008, 'Invalid synchronization message'); return; }
        try {
          if (persist) await persist(update);
          Y.applyUpdate(doc, update, client);
        } catch {
          stopped = true;
          for (const socket of sockets.clients) socket.close(1011, 'Storage unavailable');
          onStorageFailure?.();
        }
      }).finally(() => { pending--; });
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
    async close() {
      stopped = true;
      server.off('upgrade', upgrade);
      clearInterval(heartbeat);
      for (const client of sockets.clients) client.terminate();
      sockets.close();
      await queue;
      presence.destroy();
      doc.destroy();
    },
  };
}
