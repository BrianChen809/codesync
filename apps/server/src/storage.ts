import { createHash } from 'node:crypto';
import pg from 'pg';
import * as Y from 'yjs';

export const localDatabaseUrl = 'postgresql://codesync:codesync_dev@127.0.0.1:55432/codesync';

// One dedicated connection holds a session lock: distributed writers are a later milestone.
export async function openStorage(url = process.env.DATABASE_URL ?? localDatabaseUrl, name = 'main') {
  const pool = new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 3000,
    statement_timeout: 5000, query_timeout: 6000 });
  let failed = false;
  let failureHandler = () => {};
  const fail = () => { failed = true; failureHandler(); };
  pool.on('error', fail);
  const lease = await pool.connect();
  lease.on('error', fail);
  try {
    const lock = await lease.query('SELECT pg_try_advisory_lock(hashtext($1)) AS acquired', [`codesync:${name}`]);
    if (!lock.rows[0].acquired) throw new Error('Document is already owned by another backend');
    return {
      database: pool,
      onFailure(handler: () => void) { failureHandler = handler; if (failed) handler(); },
      async load(seed: Y.Doc) {
        await lease.query('BEGIN');
        try {
          const inserted = await lease.query('INSERT INTO documents(id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id', [name]);
          if (inserted.rowCount) {
            const update = Y.encodeStateAsUpdate(seed);
            await lease.query('INSERT INTO document_updates(document_id, update_hash, data) VALUES($1,$2,$3)',
              [name, createHash('sha256').update(update).digest('hex'), Buffer.from(update)]);
          }
          const result = await lease.query('SELECT data FROM document_updates WHERE document_id=$1 ORDER BY id', [name]);
          const doc = new Y.Doc();
          for (const row of result.rows) Y.applyUpdate(doc, row.data);
          await lease.query('COMMIT');
          return doc;
        } catch (error) { await lease.query('ROLLBACK'); throw error; }
      },
      async append(update: Uint8Array) {
        if (failed) throw new Error('Database connection lost');
        await pool.query('INSERT INTO document_updates(document_id, update_hash, data) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [name, createHash('sha256').update(update).digest('hex'), Buffer.from(update)]);
      },
      async close() { lease.release(true); await pool.end(); },
    };
  } catch (error) { lease.release(true); await pool.end(); throw error; }
}
