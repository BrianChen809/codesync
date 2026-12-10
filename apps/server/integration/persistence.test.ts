import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import * as sync from 'y-protocols/sync';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { openStorage } from '../src/storage';
import { attachCollaboration, createSeed } from '../src/collaboration';
import { initialCode } from '@codesync/protocol';

const databaseUrl = process.env.TEST_DATABASE_URL ?? 'postgresql://codesync:codesync_dev@127.0.0.1:55433/codesync_test';
const processes = new Set<ChildProcess>();
const clients = new Set<ReturnType<typeof client>>();

async function freePort() {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>(resolve => server.close(() => resolve()));
  return port;
}

async function launch(port: number) {
  const child = spawn(process.execPath, ['apps/server/src/index.ts'], {
    env: { ...process.env, DATABASE_URL: databaseUrl, PORT: String(port) }, windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  processes.add(child);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Backend startup timeout')), 10000);
    child.once('exit', () => { clearTimeout(timer); reject(new Error('Backend failed to start')); });
    child.stdout!.on('data', data => {
      if (data.toString().includes('server_started')) { clearTimeout(timer); resolve(); }
    });
  });
  return child;
}

async function kill(child: ChildProcess) {
  if (child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit');
    child.kill('SIGKILL'); // Only this test's own child process.
    await exited;
  }
  processes.delete(child);
}

function client(port: number, cookie = '') {
  const doc = new Y.Doc();
  const socket = new WebSocket(`ws://127.0.0.1:${port}/collaboration/main`, { headers: { Cookie: cookie } });
  let marker = 0;
  const acknowledgments = new Map<number, () => void>();
  const ready = new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.on('message', (data: Buffer) => {
      const decoder = decoding.createDecoder(new Uint8Array(data));
      const type = decoding.readVarUint(decoder);
      if (type === 5) { acknowledgments.get(decoding.readVarUint(decoder))?.(); return; }
      if (type !== 0) return;
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, 0);
      const subtype = sync.readSyncMessage(decoder, reply, doc, socket);
      if (encoding.length(reply) > 1) socket.send(encoding.toUint8Array(reply));
      if (subtype === sync.messageYjsSyncStep2) resolve();
    });
    socket.on('open', () => {
      const message = encoding.createEncoder();
      encoding.writeVarUint(message, 0); sync.writeSyncStep1(message, doc);
      socket.send(encoding.toUint8Array(message));
    });
  });
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === socket) return;
    const message = encoding.createEncoder();
    encoding.writeVarUint(message, 0); sync.writeUpdate(message, update);
    socket.send(encoding.toUint8Array(message));
  });
  const result = {
    doc, socket, ready, text: doc.getText('code'),
    saved() {
      return new Promise<void>((resolve, reject) => {
        const id = ++marker;
        const timer = setTimeout(() => { acknowledgments.delete(id); reject(new Error('Save acknowledgment timeout')); }, 5000);
        acknowledgments.set(id, () => { clearTimeout(timer); acknowledgments.delete(id); resolve(); });
        const message = encoding.createEncoder();
        encoding.writeVarUint(message, 4); encoding.writeVarUint(message, id);
        socket.send(encoding.toUint8Array(message));
      });
    },
    close() { socket.terminate(); doc.destroy(); clients.delete(result); },
  };
  clients.add(result);
  return result;
}

afterEach(async () => {
  for (const connection of [...clients]) connection.close();
  for (const child of [...processes]) await kill(child);
});

test('acknowledged insertion, deletion and reset survive abrupt process restarts without surviving clients', async () => {
  const port = await freePort();
  let backend = await launch(port);
  const registration = await fetch(`http://127.0.0.1:${port}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CodeSync-Request': '1' },
    body: JSON.stringify({ email: 'restart@example.test', password: 'restart-passphrase-123' }),
  });
  expect(registration.status).toBe(201);
  const cookie = registration.headers.get('set-cookie')!.split(';')[0]!;
  let connection = client(port, cookie); await connection.ready;
  connection.doc.transact(() => {
    connection.text.delete(0, connection.text.length);
    connection.text.insert(0, 'first line\nhello goodbye\nlast line');
  });
  await connection.saved();
  connection.close(); await kill(backend);

  backend = await launch(port);
  connection = client(port, cookie); await connection.ready;
  expect(connection.text.toString()).toBe('first line\nhello goodbye\nlast line');
  connection.text.delete('first line\nhello'.length, ' goodbye'.length);
  await connection.saved();
  connection.close(); await kill(backend);

  backend = await launch(port);
  connection = client(port, cookie); await connection.ready;
  expect(connection.text.toString()).toBe('first line\nhello\nlast line');
  connection.text.delete(0, connection.text.length);
  await connection.saved();
  connection.close(); await kill(backend);
  backend = await launch(port);
  connection = client(port, cookie); await connection.ready;
  expect(connection.text.toString()).toBe(''); // An empty saved document must not be re-seeded.
  connection.text.insert(0, initialCode); // The same transaction contents as resetting an empty editor.
  await connection.saved();
  connection.close(); await kill(backend);
  backend = await launch(port);
  connection = client(port, cookie); await connection.ready;
  expect(connection.text.toString()).toBe(initialCode);
});

test('storage de-duplicates updates and rejects a second writer', async () => {
  const store = await openStorage(databaseUrl, 'integration-dedup');
  const seed = createSeed();
  let doc: Y.Doc | undefined;
  try {
    doc = await store.load(seed);
    await expect(openStorage(databaseUrl, 'integration-dedup')).rejects.toThrow('already owned');
    const replica = new Y.Doc();
    Y.applyUpdate(replica, Y.encodeStateAsUpdate(doc));
    replica.getText('code').insert(0, '// once\n');
    const update = Y.encodeStateAsUpdate(replica, Y.encodeStateVector(doc));
    await store.append(update); await store.append(update);
    replica.destroy();
  } finally { seed.destroy(); doc?.destroy(); await store.close(); }
  const reopened = await openStorage(databaseUrl, 'integration-dedup');
  const unusedSeed = createSeed();
  const restored = await reopened.load(unusedSeed);
  try { expect(restored.getText('code').toString().split('// once\n')).toHaveLength(2); }
  finally { restored.destroy(); unusedSeed.destroy(); await reopened.close(); }
});

test('a failed durable write closes the connection without acknowledging or broadcasting the edit', async () => {
  const server = createServer();
  let rejectWrite!: (error: Error) => void;
  const write = new Promise<void>((_resolve, reject) => { rejectWrite = reject; });
  // Allow initial empty sync writes, then deliberately fail an actual edit.
  let fail = false;
  const collaboration = attachCollaboration(server, { persist: async () => { if (fail) await write; } });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const a = client(port), b = client(port);
  try {
    await Promise.all([a.ready, b.ready]); await a.saved(); await b.saved();
    fail = true;
    a.text.insert(0, '// must not reach observer\n');
    let acknowledged = false;
    a.socket.on('message', (data: Buffer) => {
      if (decoding.readVarUint(decoding.createDecoder(data)) === 5) acknowledged = true;
    });
    const barrier = encoding.createEncoder(); encoding.writeVarUint(barrier, 4); encoding.writeVarUint(barrier, 999);
    a.socket.send(encoding.toUint8Array(barrier));
    const closed = once(a.socket, 'close');
    rejectWrite(new Error('Database unavailable'));
    await closed;
    expect(acknowledged).toBe(false);
    expect(b.text.toString()).not.toContain('must not reach observer');
  } finally {
    a.close(); b.close(); await collaboration.close();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
