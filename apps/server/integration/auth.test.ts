import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID, createHash } from 'node:crypto';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import * as encoding from 'lib0/encoding';
import { createAuth } from '../src/auth';
import { createApp } from '../src/app';
import { openStorage } from '../src/storage';
import { attachCollaboration, createSeed } from '../src/collaboration';

const password = 'a unique test passphrase 123';
let storage: Awaited<ReturnType<typeof openStorage>>;
let server: Server;
let collaboration: ReturnType<typeof attachCollaboration>;
let auth: ReturnType<typeof createAuth>;
let base: string;
const sockets = new Set<WebSocket>();
beforeAll(async () => {
  storage = await openStorage(process.env.TEST_DATABASE_URL ?? 'postgresql://codesync:codesync_dev@127.0.0.1:55433/codesync_test', 'auth-integration');
  auth = createAuth(storage.database);
  const seed = createSeed();
  const document = await storage.load(seed); seed.destroy();
  server = createServer(createApp(auth));
  collaboration = attachCollaboration(server, { auth, document, persist: update=>storage.append(update) });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => { for (const socket of sockets) socket.terminate(); sockets.clear(); });
afterAll(async () => {
  await collaboration.close();
  await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
  await storage.close();
});
function api(action: string, body?: object, cookie = '', headers: Record<string, string> = {}) {
  return fetch(`${base}/api/auth/${action}`, { method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'X-CodeSync-Request': '1', Origin: 'http://127.0.0.1:5173', Cookie: cookie, ...headers },
    body: body ? JSON.stringify(body) : undefined });
}
async function register() {
  const email = `${randomUUID()}@example.test`;
  const response = await api('register', { email, password });
  expect(response.status).toBe(201);
  return { email, cookie: response.headers.get('set-cookie')!.split(';')[0]!, response };
}
async function connect(cookie: string) {
  const socket = new WebSocket(base.replace('http:', 'ws:') + '/collaboration/main', { headers: { Cookie: cookie, Origin: 'http://127.0.0.1:5173' } });
  sockets.add(socket); await once(socket, 'open'); return socket;
}
function rejectedSocket(cookie = '', origin = 'http://127.0.0.1:5173') {
  return new Promise<number>((resolve, reject) => {
    const socket = new WebSocket(base.replace('http:', 'ws:') + '/collaboration/main', { headers: { Cookie: cookie, Origin: origin } });
    sockets.add(socket);
    socket.on('error', () => {});
    socket.once('open', () => reject(new Error('Unauthorized socket opened')));
    socket.once('unexpected-response', (_request, response) => {
      response.resume(); socket.terminate(); resolve(response.statusCode!);
    });
  });
}

test('registers normalized unique accounts, stores salted hashes and protects the cookie', async () => {
  const { email, cookie, response } = await register();
  const header = response.headers.get('set-cookie')!;
  expect(header).toContain('HttpOnly'); expect(header).toContain('SameSite=Strict'); expect(header).toContain('Path=/');
  const record = await storage.database.query('SELECT password_hash FROM users WHERE email=$1', [email]);
  expect(record.rows[0].password_hash).toMatch(/^scrypt-v1\$/);
  expect(record.rows[0].password_hash).not.toContain(password);
  const sessions = await storage.database.query('SELECT token_hash FROM sessions WHERE user_id=(SELECT id FROM users WHERE email=$1)', [email]);
  expect(cookie).not.toContain(sessions.rows[0].token_hash);
  expect(sessions.rows[0].token_hash).toBe(createHash('sha256').update(cookie.split('=')[1]!).digest('hex'));
  expect((await (await api('session', undefined, cookie)).json()).user.email).toBe(email);
  expect((await api('register', { email: ` ${email.toUpperCase()} `, password })).status).toBe(409);
});

test('login rotates the previous token and gives the same response for wrong and missing credentials', async () => {
  const { email, cookie } = await register();
  const wrong = await api('login', { email, password: 'an incorrect passphrase' });
  const missing = await api('login', { email: 'missing@example.test', password });
  expect(wrong.status).toBe(401); expect(missing.status).toBe(401);
  expect(await wrong.json()).toEqual(await missing.json());
  const login = await api('login', { email: email.toUpperCase(), password }, cookie);
  expect(login.status).toBe(200);
  const replacement = login.headers.get('set-cookie')!.split(';')[0]!;
  expect(replacement).not.toBe(cookie);
  expect((await (await api('session', undefined, cookie)).json()).user).toBeNull();
  expect((await (await api('session', undefined, replacement)).json()).user.email).toBe(email);
});

test('anonymous, forged, revoked and cross-origin sockets cannot join the document', async () => {
  expect(await rejectedSocket()).toBe(401);
  expect(await rejectedSocket(`codesync_session=${'A'.repeat(43)}`)).toBe(401);
  const { cookie } = await register();
  expect(await rejectedSocket(cookie, 'https://attacker.example')).toBe(403);
  expect((await api('logout', {}, cookie)).status).toBe(204);
  expect(await rejectedSocket(cookie)).toBe(401);
});

test('logout immediately closes all sockets sharing that session without revoking another session', async () => {
  const { email, cookie } = await register();
  const anotherLogin = await api('login', { email, password });
  const anotherCookie = anotherLogin.headers.get('set-cookie')!.split(';')[0]!;
  const a = await connect(cookie), b = await connect(cookie), other = await connect(anotherCookie);
  const closed = [once(a, 'close'), once(b, 'close')];
  expect((await api('logout', {}, cookie)).status).toBe(204);
  for (const [code] of await Promise.all(closed)) expect(code).toBe(4001);
  expect(other.readyState).toBe(WebSocket.OPEN);
  expect((await (await api('session', undefined, cookie)).json()).user).toBeNull();
});

test('expired sessions reject further socket messages before persistence', async () => {
  const { email, cookie } = await register();
  const socket = await connect(cookie);
  const count = await storage.database.query("SELECT count(*) FROM document_updates WHERE document_id='auth-integration'");
  await storage.database.query('UPDATE sessions SET expires_at=now()-interval \'1 second\' WHERE user_id=(SELECT id FROM users WHERE email=$1)', [email]);
  const closed = once(socket, 'close');
  const message = encoding.createEncoder(); encoding.writeVarUint(message, 4); encoding.writeVarUint(message, 1);
  socket.send(encoding.toUint8Array(message));
  expect((await closed)[0]).toBe(4001);
  expect(await rejectedSocket(cookie)).toBe(401);
  expect((await storage.database.query("SELECT count(*) FROM document_updates WHERE document_id='auth-integration'")).rows).toEqual(count.rows);
});

test('logout racing an in-flight WebSocket admission cannot leave an authenticated socket behind', async () => {
  const { cookie } = await register();
  const original = auth.read;
  let release!: () => void;
  let started!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const entered = new Promise<void>(resolve => { started = resolve; });
  const read = jest.spyOn(auth, 'read').mockImplementation(async request => {
    const session = await original(request); started(); await waiting; return session;
  });
  try {
    const rejected = rejectedSocket(cookie);
    await entered;
    expect((await api('logout', {}, cookie)).status).toBe(204);
    release();
    expect(await rejected).toBe(401);
  } finally { release(); read.mockRestore(); }
});

test('rejects cross-site auth, missing security headers, oversized and malformed requests', async () => {
  expect((await api('register', {}, '', { Origin: 'https://attacker.example' })).status).toBe(403);
  expect((await api('register', {}, '', { 'X-CodeSync-Request': '' })).status).toBe(403);
  expect((await api('register', { email: 'x@example.test', password: 'short' })).status).toBe(400);
  expect((await api('register', { email: 'x@example.test', password: 'x'.repeat(5000) })).status).toBe(413);
  const malformed = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
  expect(malformed.status).toBe(400);
});

test('bounds authentication attempts and supplies retry guidance', async () => {
  let last: Response | undefined;
  for (let i = 0; i < 61; i++) {
    last = await api('login', {});
    if (last.status === 429) break;
  }
  expect(last!.status).toBe(429); expect(last!.headers.get('retry-after')).toBe('600');
});
