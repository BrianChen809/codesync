import { Router } from 'express';
import type { Pool } from 'pg';
import { createHash, randomUUID } from 'node:crypto';
import * as Y from 'yjs';
import { trustedOrigin, type Auth } from './auth.ts';
import { runCode } from './runner.ts';

const access = `SELECT p.id,p.name,CASE WHEN p.owner=$1 THEN 'owner' ELSE m.role END AS role
 FROM projects p LEFT JOIN members m ON p.id=m.project AND m.account=$1
 WHERE (p.owner=$1 OR m.account IS NOT NULL)`;

export async function permission(db: Pool, account: string, file: string) {
  if (file === 'main') return 'editor';
  const result = await db.query(
    `SELECT role FROM (${access}) a JOIN documents d ON a.id=d.project
    WHERE d.id=$2 AND NOT d.archived`,
    [account, file],
  );
  return result.rows[0]?.role as string | undefined;
}

export function projectApi(
  db: Pool,
  auth: Auth,
  invalidate: (project: string, account?: string, file?: string) => void,
) {
  const router = Router();
  router.use(async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!trustedOrigin(req.headers.origin) || req.headers['x-codesync-request'] !== '1') {
      res.status(403).json({ error: 'Request rejected.' });
      return;
    }
    const session = await auth.read(req);
    if (!session) {
      res.status(401).json({ error: 'Sign in again.' });
      return;
    }
    res.locals.account = session.user.id;
    next();
  });

  router.get('/', async (_req, res) => {
    const { rows } = await db.query(
      `WITH visible AS (${access})
      SELECT v.*,
      (SELECT coalesce(json_agg(json_build_object('id',id,'path',path,'archived',archived) ORDER BY path),'[]')
        FROM documents WHERE project=v.id) files,
      CASE WHEN v.role='owner' THEN (SELECT coalesce(json_agg(json_build_object('email',email,'role',role) ORDER BY email),'[]')
        FROM members JOIN users ON users.id=account WHERE project=v.id) ELSE '[]'::json END members
      FROM visible v ORDER BY name,id`,
      [res.locals.account],
    );
    res.json(rows);
  });

  router.get('/history/:file', async (req, res) => {
    const file = req.params.file;
    if (!(await permission(db, res.locals.account, file))) {
      res.sendStatus(403);
      return;
    }
    const doc = new Y.Doc();
    const versions: { id: string; date: string; text: string }[] = [];
    try {
      const { rows } = await db.query(
        'SELECT id,created_at,data FROM document_updates WHERE document_id=$1 ORDER BY id',
        [file],
      );
      if (file !== 'main') versions.push({ id: '0', date: 'Original empty file', text: '' });
      let groupStart = 0;
      for (const row of rows) {
        Y.applyUpdate(doc, row.data);
        const text = doc.getText('code').toString();
        if (text !== versions.at(-1)?.text) {
          const timestamp = row.created_at.getTime();
          // Group typing bursts, preserving the seed and the latest text of each burst.
          if (versions.length > 1 && timestamp - groupStart < 1500) versions.pop();
          else groupStart = timestamp;
          versions.push({ id: row.id, date: row.created_at.toISOString(), text });
          if (versions.length > 50) versions.shift();
        }
      }
      res.json(versions.reverse());
    } finally {
      doc.destroy();
    }
  });

  router.post('/run', async (req, res) => {
    const { file, code } = req.body ?? {};
    if (typeof file !== 'string' || typeof code !== 'string' || Buffer.byteLength(code) > 65536) {
      res.status(400).json({ error: 'Run supports files up to 64 KiB.' });
      return;
    }
    const role = await permission(db, res.locals.account, file);
    if (!role || role === 'viewer') {
      res.sendStatus(403);
      return;
    }
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    res.json(await runCode(code, controller.signal));
  });

  router.post('/', async (req, res) => {
    const { action, project, file, name, email, role } = req.body ?? {};
    const user = res.locals.account;
    const value = typeof name === 'string' ? name.trim() : '';
    const invalid = (error: string, status = 400) => {
      res.status(status).json({ error });
    };
    if (action === 'create' || action === 'renameProject') {
      if (!value || value.length > 60 || /[\x00-\x1f]/.test(value))
        return invalid('Use a workspace name of 1-60 characters.');
      if (action === 'create') {
        const id = randomUUID();
        await db.query(
          `WITH created AS (INSERT INTO projects(owner,name,id) VALUES($1,$2,$3) RETURNING id)
          INSERT INTO documents(id,project) SELECT gen_random_uuid(),id FROM created`,
          [user, value, id],
        );
        res.json({ project: id });
        return;
      }
    }
    if (typeof project !== 'string' || !/^[\da-f-]{36}$/.test(project))
      return invalid('Select a private workspace.');
    const client = await db.connect();
    let changedAccess = false;
    let affectedAccount: string | undefined;
    let committed = false;
    let selected;
    try {
      await client.query('BEGIN');
      await client.query('SELECT id FROM projects WHERE id=$1 FOR UPDATE', [project]);
      const rights = (await client.query(access + ' AND p.id=$2', [user, project])).rows[0]?.role;
      if (!rights || rights === 'viewer') return invalid('Editing access required.', 403);
      if (action === 'share' || action === 'renameProject') {
        if (rights !== 'owner') return invalid('Owner access required.', 403);
        if (action === 'renameProject')
          await client.query('UPDATE projects SET name=$1 WHERE id=$2', [value, project]);
        else {
          if (typeof email !== 'string' || !['viewer', 'editor', 'remove'].includes(role))
            return invalid('Choose an email and role.');
          const target = (
            await client.query('SELECT id FROM users WHERE email=$1', [email.trim().toLowerCase()])
          ).rows[0]?.id;
          if (!target || target === user) return invalid('Enter another registered account email.');
          affectedAccount = target;
          if (role === 'remove')
            await client.query('DELETE FROM members WHERE project=$1 AND account=$2', [project, target]);
          else
            await client.query(
              `INSERT INTO members VALUES($1,$2,$3) ON CONFLICT(project,account)
            DO UPDATE SET role=excluded.role`,
              [project, target, role],
            );
          changedAccess = true;
        }
      } else if (action === 'add' || action === 'rename') {
        if (
          value.length > 140 ||
          !value.split('/').every((part) => /^[\w-][\w .-]*$/.test(part)) ||
          !/\.(ts|js)$/.test(value)
        )
          return invalid(
            'Use a .ts or .js path like src/utils.ts. Start each part with a letter, number, dash or underscore.',
          );
        if (action === 'add') {
          const source = req.body.source ?? '';
          if (typeof source !== 'string' || Buffer.byteLength(source) > 65536 || source.includes('\0'))
            return invalid('Import a UTF-8 text file up to 64 KiB.');
          selected = randomUUID();
          await client.query('INSERT INTO documents(id,path,project) VALUES($1,$2,$3)', [
            selected,
            value,
            project,
          ]);
          if (source) {
            const doc = new Y.Doc();
            try {
              doc.getText('code').insert(0, source.replace(/\r\n?/g, '\n'));
              const bytes = Buffer.from(Y.encodeStateAsUpdate(doc));
              await client.query(
                'INSERT INTO document_updates(document_id,update_hash,data) VALUES($1,$2,$3)',
                [selected, createHash('sha256').update(bytes).digest('hex'), bytes],
              );
            } finally {
              doc.destroy();
            }
          }
        } else if (
          !(
            await client.query('UPDATE documents SET path=$1 WHERE project=$2 AND id=$3 AND NOT archived', [
              value,
              project,
              file,
            ])
          ).rowCount
        )
          return invalid('File unavailable.', 404);
      } else if (action === 'archive' || action === 'recover') {
        if (
          !(
            await client.query('UPDATE documents SET archived=$1 WHERE project=$2 AND id=$3 RETURNING id', [
              action === 'archive',
              project,
              file,
            ])
          ).rowCount
        )
          return invalid('File unavailable.', 404);
        changedAccess = true;
      } else return invalid('Unknown action.');
      await client.query('COMMIT');
      committed = true;
      if (changedAccess) invalidate(project, affectedAccount, action === 'archive' ? file : undefined);
      res.json({ file: selected });
    } catch (error) {
      if ((error as { code?: string }).code === '23505') return invalid('That path is already in use.', 409);
      throw error;
    } finally {
      try {
        if (!committed) await client.query('ROLLBACK');
      } finally {
        client.release();
      }
    }
  });
  return router;
}
