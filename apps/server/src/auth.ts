import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { Router } from 'express';
import type { Pool, PoolClient } from 'pg';
import { hashPassword, verifyPassword, PasswordBusy } from './passwords.ts';

const cookieName = 'codesync_session';
const lifetimeMs = 7 * 24 * 60 * 60 * 1000;
export interface Account { id: string; email: string }
export interface Session { id: string; user: Account; expiresAt: number }
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
export function sessionHash(request: IncomingMessage) {
  const tokens = (request.headers.cookie ?? '').split(';').map(part => part.trim())
    .filter(part => part.startsWith(`${cookieName}=`)).map(part => part.slice(cookieName.length + 1));
  return tokens.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(tokens[0]!) ? hash(tokens[0]!) : null;
}
export function trustedOrigin(origin: string | undefined) {
  return !origin || (process.env.FRONTEND_ORIGIN
    ? origin === process.env.FRONTEND_ORIGIN
    : ['http://127.0.0.1:5173', 'http://localhost:5173'].includes(origin));
}

export function createAuth(pool: Pool) {
  const revoked = new Set<(id: string) => void>();
  let revocationGeneration = 0;
  // Per-process, bounded local prototype limiter. Redis-backed limits come with scaling.
  const attempts = new Map<string, { count: number; until: number }>();
  const notifyRevoked = (id: string) => { revocationGeneration++; for (const listener of revoked) listener(id); };
  async function lookup(id: string): Promise<Session | null> {
    const result = await pool.query(`SELECT s.token_hash, s.expires_at, u.id, u.email
      FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now()`, [id]);
    const row = result.rows[0];
    return row ? { id: row.token_hash, user: { id: row.id, email: row.email }, expiresAt: row.expires_at.getTime() } : null;
  }
  async function read(request: IncomingMessage) {
    const id = sessionHash(request);
    return id ? lookup(id) : null;
  }
  function setCookie(response: import('express').Response, token: string, clear = false) {
    response.cookie(cookieName, token, { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production',
      path: '/', maxAge: clear ? 0 : lifetimeMs });
  }
  async function issue(client: PoolClient, userId: string, oldId: string | null) {
    const token = randomBytes(32).toString('base64url');
    if (oldId) await client.query('DELETE FROM sessions WHERE token_hash=$1', [oldId]);
    await client.query('DELETE FROM sessions WHERE expires_at<=now()');
    await client.query('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)',
      [hash(token), userId, new Date(Date.now() + lifetimeMs)]);
    return token;
  }
  const router = Router();
  router.use((_request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });
  router.use((request, response, next) => {
    if (request.method !== 'GET' && (!trustedOrigin(request.headers.origin) || request.headers['x-codesync-request'] !== '1')) {
      response.status(403).json({ error: 'Request origin or security header rejected.' }); return;
    }
    next();
  });
  router.get('/session', async (request, response) => {
    response.json({ user: (await read(request))?.user ?? null });
  });
  for (const mode of ['register', 'login'] as const) {
    router.post(`/${mode}`, async (request, response) => {
      const now = Date.now();
      for (const [key, value] of attempts) if (value.until <= now) attempts.delete(key);
      const key = request.socket.remoteAddress ?? 'unknown';
      const entry = attempts.get(key) ?? { count: 0, until: now + 10 * 60 * 1000 };
      if (entry.count >= 60 || (!attempts.has(key) && attempts.size >= 1000)) {
        response.set('Retry-After', '600').status(429).json({ error: 'Too many attempts. Try again later.' }); return;
      }
      entry.count++; attempts.set(key, entry);
      const { email, password } = request.body ?? {};
      if (typeof email !== 'string' || email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
        typeof password !== 'string' || password.length < 12 || password.length > 128) {
        response.status(400).json({ error: 'Enter a valid email and a password of 12–128 characters.' }); return;
      }
      const normalized = email.trim().toLowerCase();
      let user: Account;
      let passwordHash: string | undefined;
      try {
        if (mode === 'register') {
          passwordHash = await hashPassword(password);
          user = { id: randomUUID(), email: normalized };
        } else {
          const result = await pool.query('SELECT id,email,password_hash FROM users WHERE email=$1', [normalized]);
          const row = result.rows[0];
          if (!await verifyPassword(password, row?.password_hash)) {
            response.status(401).json({ error: 'Email or password is incorrect.' }); return;
          }
          user = { id: row.id, email: row.email };
        }
      } catch (error) {
        if (error instanceof PasswordBusy) {
          response.set('Retry-After', '2').status(503).json({ error: 'Sign-in service is busy. Try again.' }); return;
        }
        throw error;
      }
      const oldId = sessionHash(request);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        if (mode === 'register') await client.query('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)',
          [user.id, user.email, passwordHash]);
        const token = await issue(client, user.id, oldId);
        await client.query('COMMIT');
        if (oldId) notifyRevoked(oldId);
        setCookie(response, token);
        response.status(mode === 'register' ? 201 : 200).json({ user });
      } catch (error) {
        await client.query('ROLLBACK');
        if ((error as { code?: string }).code === '23505') {
          response.status(409).json({ error: 'Unable to create this account. Try signing in.' }); return;
        }
        throw error;
      } finally { client.release(); }
    });
  }
  router.post('/logout', async (request, response) => {
    const id = sessionHash(request);
    if (id) {
      await pool.query('DELETE FROM sessions WHERE token_hash=$1', [id]);
      notifyRevoked(id);
    }
    setCookie(response, '', true);
    response.status(204).end();
  });
  return {
    router, read, lookup,
    generation: () => revocationGeneration,
    onRevoked(listener: (id: string) => void) { revoked.add(listener); return () => { revoked.delete(listener); }; },
  };
}
export type Auth = ReturnType<typeof createAuth>;
