import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import * as sync from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import { initialCode } from '@codesync/protocol';
import { createApp } from '../src/app';
import { attachCollaboration } from '../src/collaboration';

let server: Server;
let collaboration: ReturnType<typeof attachCollaboration>;
let url: string;
const cleanup: (() => void)[] = [];

beforeEach(async () => {
  server = createServer(createApp());
  collaboration = attachCollaboration(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/collaboration/main`;
});

afterEach(async () => {
  for (const close of cleanup.splice(0)) close();
  await collaboration.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function connect(options: { autoPong?: boolean } = {}) {
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  awareness.setLocalState(null);
  const text = doc.getText('code');
  const socket = new WebSocket(url, options);
  cleanup.push(() => { socket.terminate(); awareness.destroy(); doc.destroy(); });
  const ready = new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.on('message', (bytes: Buffer) => {
      const decoder = decoding.createDecoder(new Uint8Array(bytes));
      const messageType = decoding.readVarUint(decoder);
      if (messageType === 1) {
        applyAwarenessUpdate(awareness, decoding.readVarUint8Array(decoder), socket);
        return;
      }
      expect(messageType).toBe(0);
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, 0);
      const type = sync.readSyncMessage(decoder, reply, doc, socket);
      if (encoding.length(reply) > 1) socket.send(encoding.toUint8Array(reply));
      if (type === sync.messageYjsSyncStep2) resolve();
    });
    socket.once('open', () => {
      const message = encoding.createEncoder();
      encoding.writeVarUint(message, 0);
      sync.writeSyncStep1(message, doc);
      socket.send(encoding.toUint8Array(message));
    });
  });
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === socket || socket.readyState !== WebSocket.OPEN) return;
    const message = encoding.createEncoder();
    encoding.writeVarUint(message, 0);
    sync.writeUpdate(message, update);
    socket.send(encoding.toUint8Array(message));
  });
  awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === socket || socket.readyState !== WebSocket.OPEN) return;
    const message = encoding.createEncoder();
    encoding.writeVarUint(message, 1);
    encoding.writeVarUint8Array(message, encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]));
    socket.send(encoding.toUint8Array(message));
  });
  await ready;
  return { doc, text, socket, awareness };
}

async function eventually(predicate: () => boolean) {
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Clients did not converge');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test('seeds once and converges through the server after concurrent edits', async () => {
  const [a, b] = await Promise.all([connect(), connect()]);
  expect(a.text.toString()).toBe(initialCode);
  expect(b.text.toString()).toBe(initialCode);
  // Both replicas edit before either receives the other update.
  a.text.insert(0, '// Alice\n');
  b.text.insert(0, '// Bob\n');
  await eventually(() => a.text.toString() === b.text.toString());
  expect(a.text.toString()).toContain('// Alice\n');
  expect(a.text.toString()).toContain('// Bob\n');
  expect(a.text.toString().split(initialCode)).toHaveLength(2);
  const lateJoiner = await connect();
  expect(lateJoiner.text.toString()).toBe(a.text.toString());
});

test('retains the document when all clients close and a new one joins', async () => {
  const a = await connect();
  a.text.insert(0, '// retained in server memory\n');
  const observer = await connect();
  await eventually(() => observer.text.toString().includes('// retained in server memory'));
  await Promise.all([a.socket, observer.socket].map((socket) => new Promise<void>((resolve) => {
    socket.once('close', () => resolve());
    socket.close();
  })));
  const later = await connect();
  expect(later.text.toString()).toContain('// retained in server memory');
});

test('does not duplicate the sample when surviving client state meets a restarted server', async () => {
  const a = await connect();
  a.text.insert(0, '// surviving browser edit\n');
  const state = Y.encodeStateAsUpdate(a.doc);
  await collaboration.close();
  // Recreate the in-memory document while keeping the HTTP listener for this test.
  collaboration = attachCollaboration(server);
  const b = await connect();
  Y.applyUpdate(b.doc, state);
  const observer = await connect();
  await eventually(() => observer.text.toString().includes('// surviving browser edit'));
  expect(observer.text.toString()).toBe('// surviving browser edit\n' + initialCode);
});

test('rejects malformed frames without taking down the shared document', async () => {
  const a = await connect();
  const closed = new Promise<number>((resolve) => a.socket.once('close', (code) => resolve(code)));
  a.socket.send(new Uint8Array([255]));
  expect(await closed).toBe(1008);
  const b = await connect();
  expect(b.text.toString()).toBe(initialCode);
});

test('rejects browser connections from unrelated origins', async () => {
  const socket = new WebSocket(url, { origin: 'https://example.com' });
  cleanup.push(() => socket.terminate());
  socket.on('error', () => {});
  const status = await new Promise<number | undefined>((resolve) => {
    socket.once('unexpected-response', (_request, response) => {
      response.resume();
      socket.terminate();
      resolve(response.statusCode);
    });
  });
  expect(status).toBe(403);
});

test('shares names and selections with late joiners and removes closed users', async () => {
  const a = await connect();
  a.awareness.setLocalState({ user: { name: 'Alice', color: '#71e8cc' }, selection: {
    anchor: Y.createRelativePositionFromTypeIndex(a.text, 4),
    head: Y.createRelativePositionFromTypeIndex(a.text, 8),
  } });
  const b = await connect();
  await eventually(() => b.awareness.getStates().get(a.doc.clientID)?.user?.name === 'Alice');
  expect(b.awareness.getStates().get(a.doc.clientID)?.selection).toBeDefined();
  a.awareness.setLocalStateField('user', { name: 'Renamed Alice', color: '#7db7ff' });
  await eventually(() => b.awareness.getStates().get(a.doc.clientID)?.user?.name === 'Renamed Alice');
  a.socket.close();
  await eventually(() => !b.awareness.getStates().has(a.doc.clientID));
  expect(b.text.toString()).toBe(initialCode);
});

test('ignores attempts to overwrite another connected user', async () => {
  const a = await connect();
  const b = await connect();
  a.awareness.setLocalState({ user: { name: 'Alice', color: '#71e8cc' } });
  b.awareness.setLocalState({ user: { name: 'Bob', color: '#7db7ff' } });
  await eventually(() => b.awareness.getStates().has(a.doc.clientID));
  const record = encoding.createEncoder();
  encoding.writeVarUint(record, 1);
  encoding.writeVarUint(record, a.doc.clientID);
  encoding.writeVarUint(record, 99999);
  encoding.writeVarString(record, JSON.stringify({ user: { name: 'Impostor', color: '#ff9292' } }));
  const message = encoding.createEncoder();
  encoding.writeVarUint(message, 1);
  encoding.writeVarUint8Array(message, encoding.toUint8Array(record));
  b.socket.send(encoding.toUint8Array(message));
  // A following valid update confirms the server processed this connection's queue.
  b.awareness.setLocalStateField('user', { name: 'Bob updated', color: '#7db7ff' });
  await eventually(() => a.awareness.getStates().get(b.doc.clientID)?.user?.name === 'Bob updated');
  const c = await connect();
  await eventually(() => c.awareness.getStates().has(a.doc.clientID));
  expect(c.awareness.getStates().get(a.doc.clientID)?.user.name).toBe('Alice');
});

test('rejects unsafe presence profiles without changing document text', async () => {
  const a = await connect();
  const closed = new Promise<number>((resolve) => a.socket.once('close', (code) => resolve(code)));
  a.awareness.setLocalState({ user: { name: 'Alice', color: 'red; } body { display: none' } });
  expect(await closed).toBe(1008);
  const b = await connect();
  expect(b.text.toString()).toBe(initialCode);
  expect(b.awareness.getStates().has(a.doc.clientID)).toBe(false);
});

test('clears presence for a connection that stops answering heartbeats', async () => {
  await collaboration.close();
  collaboration = attachCollaboration(server, { heartbeatIntervalMs: 150 });
  const observer = await connect();
  const silent = await connect({ autoPong: false });
  silent.awareness.setLocalState({ user: { name: 'Silent', color: '#71e8cc' } });
  await eventually(() => observer.awareness.getStates().has(silent.doc.clientID));
  await eventually(() => !observer.awareness.getStates().has(silent.doc.clientID));
  expect(observer.text.toString()).toBe(initialCode);
});
