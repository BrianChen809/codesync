import { readFile, readdir } from 'node:fs/promises';
import pg from 'pg';
import { localDatabaseUrl } from './storage.ts';

const client = new pg.Client({ connectionString: process.env.DATABASE_URL ?? localDatabaseUrl });
try {
  await client.connect();
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(247681)');
  await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY)');
  const directory = new URL('../../../database/migrations/', import.meta.url);
  const files = (await readdir(directory)).filter(name => /^\d{3}_[a-z_]+\.sql$/.test(name)).sort();
  for (const file of files) {
    const version = Number(file.slice(0, 3));
    const applied = await client.query('SELECT version FROM schema_migrations WHERE version=$1', [version]);
    if (!applied.rowCount) {
      await client.query(await readFile(new URL(file, directory), 'utf8'));
      await client.query('INSERT INTO schema_migrations VALUES($1)', [version]);
    }
  }
  await client.query('COMMIT');
  console.log('Database migration complete.');
} catch { await client.query('ROLLBACK').catch(() => {}); console.error('Migration failed. Check PostgreSQL and DATABASE_URL.'); process.exitCode = 1;
} finally { await client.end(); }
