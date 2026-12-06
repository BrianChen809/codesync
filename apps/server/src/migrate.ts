import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { localDatabaseUrl } from './storage.ts';

const client = new pg.Client({ connectionString: process.env.DATABASE_URL ?? localDatabaseUrl });
try {
  await client.connect();
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(247681)');
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY)');
  const applied = await client.query('SELECT version FROM schema_migrations WHERE version=1');
  if (!applied.rowCount) {
    await client.query(await readFile(new URL('../../../database/migrations/001_documents.sql', import.meta.url), 'utf8'));
    await client.query('INSERT INTO schema_migrations VALUES(1)');
  }
  await client.query('COMMIT');
  console.log('Database migration complete.');
} catch { await client.query('ROLLBACK').catch(() => {}); console.error('Migration failed. Check PostgreSQL and DATABASE_URL.'); process.exitCode = 1;
} finally { await client.end(); }
