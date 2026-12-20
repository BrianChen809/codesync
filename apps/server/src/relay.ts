import { randomUUID } from 'node:crypto';
import { createClient } from 'redis';
import type { Pool } from 'pg';
import type { attachCollaboration } from './collaboration.ts';

type Room = ReturnType<typeof attachCollaboration>;

export async function createRelay(db: Pool, url: string) {
  const sender = randomUUID();
  const channel = 'codesync:' + (await db.query('SELECT current_database() AS name')).rows[0].name;
  const pub = createClient({ url, disableOfflineQueue: true, commandsQueueMaxLength: 256 });
  const sub = pub.duplicate();
  for (const connection of [pub, sub]) {
    connection.on('error', () => {
      /* Reconciliation continues during Redis outages. */
    });
    void connection.connect().catch(() => {});
  }
  const rooms = new Map<string, { room: Room; cursor: string; syncing: boolean; again: boolean }>();
  let stopped = false;
  let flushing = false;
  let pendingFlush = false;
  function send(file: string, bytes?: Uint8Array) {
    return pub.publish(
      channel,
      JSON.stringify({ file, sender, data: bytes && Buffer.from(bytes).toString('base64') }),
    );
  }
  async function flush() {
    if (!pub.isReady || stopped) return;
    // Coalesce, but never discard a commit that arrived after the SELECT.
    if (flushing) {
      pendingFlush = true;
      return;
    }
    pendingFlush = false;
    flushing = true;
    try {
      const { rows } = await db.query(
        'SELECT id,document_id FROM document_updates WHERE NOT announced ORDER BY id LIMIT 128',
      );
      if (!rows.length) return;
      for (const file of new Set<string>(rows.map((row) => row.document_id))) await send(file);
      await db.query('UPDATE document_updates SET announced=true WHERE id=ANY($1::bigint[])', [
        rows.map((row) => row.id),
      ]);
    } catch {
      /* Pending rows are retried on the next tick. */
    } finally {
      flushing = false;
      if (pendingFlush) void flush();
    }
  }
  async function reconcile(file: string) {
    const entry = rooms.get(file);
    if (!entry || stopped) return;
    if (entry.syncing) {
      entry.again = true;
      return;
    }
    entry.again = false;
    entry.syncing = true;
    try {
      const { rows } = await db.query(
        'SELECT id,data FROM document_updates WHERE document_id=$1 AND id>$2 ORDER BY id LIMIT 512',
        [file, entry.cursor],
      );
      await entry.room.recheck();
      for (const row of rows) {
        entry.room.merge(row.data);
        entry.cursor = row.id;
      }
    } catch {
      if (!stopped) console.warn(JSON.stringify({ level: 'warn', event: 'reconciliation_retry' }));
    } finally {
      entry.syncing = false;
      if (entry.again) void reconcile(file);
    }
  }
  function requestPresence(file: string) {
    if (pub.isReady) void pub.publish(channel, JSON.stringify({ file, sender, join: true })).catch(() => {});
  }
  function receive(message: string) {
    try {
      const event = JSON.parse(message);
      if (event.join) {
        if (event.sender !== sender) rooms.get(event.file)?.room.publishLocal();
        return;
      }
      if (event.sender === sender && event.data) return;
      if (event.data) rooms.get(event.file)?.room.receivePresence(Buffer.from(event.data, 'base64'));
      else void reconcile(event.file);
    } catch {
      /* Invalid transient notification. */
    }
  }
  let subscribed = false;
  const timer = setInterval(() => {
    if (sub.isReady && !subscribed) {
      subscribed = true;
      void sub
        .subscribe(channel, receive)
        .then(() => {
          for (const file of rooms.keys()) requestPresence(file);
        })
        .catch(() => {
          subscribed = false;
        });
    }
    void flush();
    for (const file of rooms.keys()) void reconcile(file);
  }, 1000);
  timer.unref();
  return {
    flush,
    add(file: string, room: Room, cursor: string) {
      rooms.set(file, { room, cursor, syncing: false, again: false });
      requestPresence(file);
      void reconcile(file);
    },
    remove(file: string) {
      rooms.delete(file);
    },
    presence(file: string, bytes: Uint8Array) {
      if (pub.isReady) void send(file, bytes).catch(() => {});
    },
    close() {
      stopped = true;
      clearInterval(timer);
      rooms.clear();
      for (const client of [pub, sub]) if (client.isOpen) client.destroy();
    },
  };
}
