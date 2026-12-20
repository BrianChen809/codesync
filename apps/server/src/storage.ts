import { createHash } from 'node:crypto';
import pg from 'pg';
import * as Y from 'yjs';

export const localDatabaseUrl = 'postgresql://codesync:codesync_dev@127.0.0.1:55432/codesync';

// A shared cluster lease and an exclusive standalone lease cannot coexist.
export async function openStorage(
  url = process.env.DATABASE_URL ?? localDatabaseUrl,
  name = 'main',
  distributed = false,
) {
  const pool = new pg.Pool({
    connectionString: url,
    max: 5,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
    query_timeout: 6000,
  });
  let loadedThrough = '0';
  let failed = false;
  let failureHandler = () => {};
  const fail = () => {
    failed = true;
    failureHandler();
  };
  pool.on('error', fail);
  const lease = await pool.connect();
  lease.on('error', fail);
  try {
    const lock = await lease.query(
      distributed
        ? 'SELECT pg_try_advisory_lock_shared(hashtext($1)) AS acquired'
        : 'SELECT pg_try_advisory_lock(hashtext($1)) AS acquired',
      [`codesync:${name}`],
    );
    if (!lock.rows[0].acquired) throw new Error('Document is already owned by another backend');
    return {
      database: pool,
      get loadedThrough() {
        return loadedThrough;
      },
      onFailure(handler: () => void) {
        failureHandler = handler;
        if (failed) handler();
      },
      async load(seed: Y.Doc) {
        await lease.query('BEGIN');
        try {
          const inserted = await lease.query(
            'INSERT INTO documents(id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id',
            [name],
          );
          if (inserted.rowCount) {
            const update = Y.encodeStateAsUpdate(seed);
            await lease.query(
              'INSERT INTO document_updates(document_id, update_hash, data) VALUES($1,$2,$3)',
              [name, createHash('sha256').update(update).digest('hex'), Buffer.from(update)],
            );
          }
          const result = await lease.query(
            'SELECT id,data FROM document_updates WHERE document_id=$1 ORDER BY id',
            [name],
          );
          const doc = new Y.Doc();
          for (const row of result.rows) Y.applyUpdate(doc, row.data);
          await lease.query('COMMIT');
          loadedThrough = result.rows.at(-1)?.id ?? '0';
          return doc;
        } catch (error) {
          await lease.query('ROLLBACK');
          throw error;
        }
      },
      async append(update: Uint8Array, file = name, account?: string) {
        if (failed) throw new Error('Database connection lost');
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          if (file !== name) {
            // Serialize file writes with membership and archive changes.
            await client.query(
              'SELECT id FROM projects WHERE id=(SELECT project FROM documents WHERE id=$1) FOR SHARE',
              [file],
            );
            const allowed = await client.query(
              `SELECT 1 FROM documents d JOIN projects p ON p.id=d.project
              LEFT JOIN members m ON m.project=p.id AND m.account=$2
              WHERE d.id=$1 AND NOT d.archived AND (p.owner=$2 OR m.role='editor')`,
              [file, account],
            );
            if (!allowed.rowCount) {
              await client.query('ROLLBACK');
              return false;
            }
          }
          // Allocate the log ID only after taking the file lock, so a later
          // commit cannot slip past another replica's replay cursor.
          await client.query('SELECT id FROM documents WHERE id=$1 FOR UPDATE', [file]);
          await client.query(
            'INSERT INTO document_updates(document_id,update_hash,data,announced) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
            [file, createHash('sha256').update(update).digest('hex'), Buffer.from(update), !distributed],
          );
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      },
      async close() {
        lease.release(true);
        await pool.end();
      },
    };
  } catch (error) {
    lease.release(true);
    await pool.end();
    throw error;
  }
}
