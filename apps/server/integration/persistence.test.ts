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

const databaseUrl =
  process.env.TEST_DATABASE_URL ?? 'postgresql://codesync:codesync_dev@127.0.0.1:55433/codesync_test';
const processes = new Set<ChildProcess>();
const clients = new Set<ReturnType<typeof client>>();

async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

async function launch(port: number, redis = '') {
  const child = spawn(process.execPath, ['apps/server/src/index.ts'], {
    env: { ...process.env, CODESYNC_REDIS_URL: redis, DATABASE_URL: databaseUrl, PORT: String(port) },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  processes.add(child);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Backend startup timeout')), 10000);
    child.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('Backend failed to start'));
    });
    child.stdout!.on('data', (data) => {
      if (data.toString().includes('server_started')) {
        clearTimeout(timer);
        resolve();
      }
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

function client(port: number, cookie = '', file = 'main') {
  const doc = new Y.Doc();
  const socket = new WebSocket(`ws://127.0.0.1:${port}/collaboration/${file}`, {
    headers: { Cookie: cookie },
  });
  let marker = 0;
  const acknowledgments = new Map<number, () => void>();
  const ready = new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.on('message', (data: Buffer) => {
      const decoder = decoding.createDecoder(new Uint8Array(data));
      const type = decoding.readVarUint(decoder);
      if (type === 5) {
        acknowledgments.get(decoding.readVarUint(decoder))?.();
        return;
      }
      if (type !== 0) return;
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, 0);
      const subtype = sync.readSyncMessage(decoder, reply, doc, socket);
      if (encoding.length(reply) > 1) socket.send(encoding.toUint8Array(reply));
      if (subtype === sync.messageYjsSyncStep2) resolve();
    });
    socket.on('open', () => {
      const message = encoding.createEncoder();
      encoding.writeVarUint(message, 0);
      sync.writeSyncStep1(message, doc);
      socket.send(encoding.toUint8Array(message));
    });
  });
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === socket) return;
    const message = encoding.createEncoder();
    encoding.writeVarUint(message, 0);
    sync.writeUpdate(message, update);
    socket.send(encoding.toUint8Array(message));
  });
  const result = {
    doc,
    socket,
    ready,
    text: doc.getText('code'),
    saved() {
      return new Promise<void>((resolve, reject) => {
        const id = ++marker;
        const timer = setTimeout(() => {
          acknowledgments.delete(id);
          reject(new Error('Save acknowledgment timeout'));
        }, 5000);
        acknowledgments.set(id, () => {
          clearTimeout(timer);
          acknowledgments.delete(id);
          resolve();
        });
        const message = encoding.createEncoder();
        encoding.writeVarUint(message, 4);
        encoding.writeVarUint(message, id);
        socket.send(encoding.toUint8Array(message));
      });
    },
    close() {
      socket.terminate();
      doc.destroy();
      clients.delete(result);
    },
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
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CodeSync-Request': '1' },
    body: JSON.stringify({ email: 'restart@example.test', password: 'restart-passphrase-123' }),
  });
  expect(registration.status).toBe(201);
  const cookie = registration.headers.get('set-cookie')!.split(';')[0]!;
  let connection = client(port, cookie);
  await connection.ready;
  connection.doc.transact(() => {
    connection.text.delete(0, connection.text.length);
    connection.text.insert(0, 'first line\nhello goodbye\nlast line');
  });
  await connection.saved();
  connection.close();
  await kill(backend);

  backend = await launch(port);
  connection = client(port, cookie);
  await connection.ready;
  expect(connection.text.toString()).toBe('first line\nhello goodbye\nlast line');
  connection.text.delete('first line\nhello'.length, ' goodbye'.length);
  await connection.saved();
  connection.close();
  await kill(backend);

  backend = await launch(port);
  connection = client(port, cookie);
  await connection.ready;
  expect(connection.text.toString()).toBe('first line\nhello\nlast line');
  connection.text.delete(0, connection.text.length);
  await connection.saved();
  connection.close();
  await kill(backend);
  backend = await launch(port);
  connection = client(port, cookie);
  await connection.ready;
  expect(connection.text.toString()).toBe(''); // An empty saved document must not be re-seeded.
  connection.text.insert(0, initialCode); // The same transaction contents as resetting an empty editor.
  await connection.saved();
  connection.close();
  await kill(backend);
  backend = await launch(port);
  connection = client(port, cookie);
  await connection.ready;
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
    await store.append(update);
    await store.append(update);
    replica.destroy();
  } finally {
    seed.destroy();
    doc?.destroy();
    await store.close();
  }
  const reopened = await openStorage(databaseUrl, 'integration-dedup');
  const unusedSeed = createSeed();
  const restored = await reopened.load(unusedSeed);
  try {
    expect(restored.getText('code').toString().split('// once\n')).toHaveLength(2);
  } finally {
    restored.destroy();
    unusedSeed.destroy();
    await reopened.close();
  }
});

test('a failed durable write closes the connection without acknowledging or broadcasting the edit', async () => {
  const server = createServer();
  let rejectWrite!: (error: Error) => void;
  const write = new Promise<void>((_resolve, reject) => {
    rejectWrite = reject;
  });
  // Allow initial empty sync writes, then deliberately fail an actual edit.
  let fail = false;
  const collaboration = attachCollaboration(server, {
    persist: async () => {
      if (fail) await write;
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const a = client(port),
    b = client(port);
  try {
    await Promise.all([a.ready, b.ready]);
    await a.saved();
    await b.saved();
    fail = true;
    a.text.insert(0, '// must not reach observer\n');
    let acknowledged = false;
    a.socket.on('message', (data: Buffer) => {
      if (decoding.readVarUint(decoding.createDecoder(data)) === 5) acknowledged = true;
    });
    const barrier = encoding.createEncoder();
    encoding.writeVarUint(barrier, 4);
    encoding.writeVarUint(barrier, 999);
    a.socket.send(encoding.toUint8Array(barrier));
    const closed = once(a.socket, 'close');
    rejectWrite(new Error('Database unavailable'));
    await closed;
    expect(acknowledged).toBe(false);
    expect(b.text.toString()).not.toContain('must not reach observer');
  } finally {
    a.close();
    b.close();
    await collaboration.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('two backends merge concurrent edits, reconcile without Redis and recover on restart', async () => {
  const first = await freePort();
  const primary = await launch(first, process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:1');
  const second = await freePort();
  await launch(second, process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:1');
  const registration = await fetch(`http://127.0.0.1:${first}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CodeSync-Request': '1' },
    body: JSON.stringify({ email: 'replica@example.test', password: 'replica-passphrase-123' }),
  });
  const cookie = registration.headers.get('set-cookie')!.split(';')[0];
  const a = client(first, cookie),
    b = client(second, cookie);
  await Promise.all([a.ready, b.ready]);
  a.text.insert(0, 'left');
  b.text.insert(0, 'right');
  await Promise.all([a.saved(), b.saved()]);
  for (let count = 0; count < 60 && a.text.toString() !== b.text.toString(); count++)
    await new Promise((resolve) => setTimeout(resolve, 100));
  expect(a.text.toString()).toBe(b.text.toString());
  expect(a.text.toString()).toContain('left');
  expect(a.text.toString()).toContain('right');
  a.close();
  await kill(primary);
  b.text.insert(0, 'after failure');
  await b.saved();
  await launch(first, 'redis://127.0.0.1:1');
  const recovered = client(first, cookie);
  await recovered.ready;
  expect(recovered.text.toString()).toBe(b.text.toString());
}, 45000);

// Opt-in because this measures real local services and writes to the disposable test DB.
if (process.env.CODESYNC_BENCH === '1') {
  for (const count of [1, 2])
    test(
      'local relay benchmark ' + count,
      async () => {
        const ports: number[] = [];
        for (let i = 0; i < count; i++) {
          const port = await freePort();
          await launch(port, count === 2 ? 'redis://127.0.0.1:56379' : '');
          ports.push(port);
        }
        const registration = await fetch(`http://127.0.0.1:${ports[0]}/api/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CodeSync-Request': '1' },
          body: JSON.stringify({
            email: 'bench' + count + '@example.test',
            password: 'benchmark-passphrase-123',
          }),
        });
        expect(registration.status).toBe(201);
        const cookie = registration.headers.get('set-cookie')!.split(';')[0];
        const url = 'http://127.0.0.1:' + ports[0] + '/api/projects';
        const headers = {'Content-Type':'application/json','X-CodeSync-Request':'1',Cookie:cookie};
        const created = await fetch(url,{headers,method:'POST',body:JSON.stringify({action:'create',name:'Load'})});
        expect(created.status).toBe(200);
        const projects = await (await fetch(url,{headers})).json();
        const file = projects[0].files[0].id;
        const peers = Array.from({ length: 10 }, (_, i) => client(ports[i % count], cookie, file));
        await Promise.all(peers.map((peer) => peer.ready));
        await Promise.all(peers.map((peer) => peer.saved()));
        const durations: number[] = [];
        const initial = peers[0].text.toString();
        function round(index: number) {
          const start = performance.now();
          const target = initial.length + 10 * (index + 1);
          const visible = peers.map(
            (peer) =>
              new Promise<void>((resolve) => {
                const check = () => {
                  if (peer.text.length === target) {
                    peer.text.unobserve(check);
                    resolve();
                  }
                };
                peer.text.observe(check);
              }),
          );
          peers.forEach((peer, i) => peer.text.insert(0, String(i)));
          return Promise.all([...visible, ...peers.map((peer) => peer.saved())]).then(() => {
            expect(new Set(peers.map((peer) => peer.text.toString())).size).toBe(1);
            return performance.now() - start;
          });
        }
        await round(0);
        for (let i = 1; i <= 20; i++) durations.push(await round(i));
        const seconds = durations.reduce((a, b) => a + b, 0) / 1000;
        durations.sort((a, b) => a - b);
        const memory = await Promise.all(
          ports.map(async (port) => {
            const metrics = await (await fetch('http://127.0.0.1:' + port + '/metrics')).text();
            return Number(metrics.match(/process_resident_memory_bytes (\d+)/)?.[1]) / 1048576;
          }),
        );
        console.log(
          JSON.stringify({
            servers: count,
            clients: 10,
            edits: 200,
            editsPerSecond: 200 / seconds,
            medianMs: (durations[9] + durations[10]) / 2,
            p95Ms: durations[18],
            rssMiB: memory,
          }),
        );
        const before = performance.now();
        const victim = [...processes][0];
        await kill(victim);
        await launch(ports[0], count === 2 ? 'redis://127.0.0.1:56379' : '');
        const replacement = client(ports[0], cookie, file);
        await replacement.ready;
        expect(replacement.text.toString()).toBe(peers[0].text.toString());
        console.log('Restart through first sync (ms)', performance.now() - before);
      },
      90000,
    );
}

test('private rooms reject uninvited sockets and viewer writes, and concurrent paths remain unique', async () => {
  const port = await freePort();
  await launch(port);
  const base = 'http://127.0.0.1:' + port + '/api/';
  const headers = { 'Content-Type': 'application/json', 'X-CodeSync-Request': '1' };
  async function account(email: string) {
    const response = await fetch(base + 'auth/register', {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, password: 'private-test-passphrase' }),
    });
    expect(response.status).toBe(201);
    return response.headers.get('set-cookie')!.split(';')[0];
  }
  const owner = await account('owner@example.test');
  const email = 'reader@example.test';
  const reader = await account(email);
  function mutate(body: object) {
    return fetch(base + 'projects', {
      method: 'POST',
      headers: { ...headers, Cookie: owner },
      body: JSON.stringify(body),
    });
  }
  const { project } = await (await mutate({ action: 'create', name: 'Race' })).json();
  const attempts = await Promise.all(
    ['Test.ts', 'test.ts'].map((name) => mutate({ action: 'add', project, name })),
  );
  expect(attempts.map((r) => r.status).sort()).toEqual([200, 409]);
  const { file } = await attempts.find((r) => r.ok)!.json();
  const blocked = client(port, reader, file);
  await expect(blocked.ready).rejects.toThrow('403');
  blocked.close();
  expect((await mutate({ action: 'share', project, email, role: 'viewer' })).ok).toBe(true);
  const viewer = client(port, reader, file);
  const editor = client(port, owner, file);
  await Promise.all([viewer.ready, editor.ready]);
  const closed = once(viewer.socket, 'close');
  viewer.text.insert(0, 'must not persist');
  expect((await closed)[0]).toBe(4003);
  expect(editor.text.toString()).toBe('');
  const history = await fetch(base + 'projects/history/' + file, { headers: { ...headers, Cookie: owner } });
  expect((await history.json())[0].text).toBe('');
});
