import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import * as sync from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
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
  collaboration.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function connect() {
  const doc = new Y.Doc();
  const text = doc.getText('code');
  const socket = new WebSocket(url);
  cleanup.push(() => { socket.terminate(); doc.destroy(); });
  const ready = new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.on('message', (bytes: Buffer) => {
      const decoder = decoding.createDecoder(new Uint8Array(bytes));
      expect(decoding.readVarUint(decoder)).toBe(0);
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
  await ready;
  return { doc, text, socket };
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
  collaboration.close();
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
