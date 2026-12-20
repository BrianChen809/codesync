import { WebSocket, type WebSocketServer } from 'ws';
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness';
import type { Doc } from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { readUserProfile } from '@codesync/protocol';

function validPosition(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const position = value as Record<string, unknown>;
  if (position.tname != null && position.tname !== 'code') return false;
  if (position.assoc != null && ![-1, 0, 1].includes(position.assoc as number)) return false;
  return [position.type, position.item].every((id) => {
    if (id == null) return true;
    if (typeof id !== 'object') return false;
    const { client, clock } = id as Record<string, unknown>;
    return (
      Number.isSafeInteger(client) &&
      (client as number) >= 0 &&
      Number.isSafeInteger(clock) &&
      (clock as number) >= 0
    );
  });
}

export function createPresence(doc: Doc, sockets: WebSocketServer, publish?: (data: Uint8Array) => void) {
  const awareness = new Awareness(doc);
  awareness.setLocalState(null); // The server is not a participant.
  const owners = new Map<number, WebSocket>();
  const clientIds = new Map<WebSocket, number>();

  function send(client: WebSocket, ids: number[]) {
    if (client.readyState !== WebSocket.OPEN) return;
    if (client.bufferedAmount > 1024 * 1024) {
      client.close(1013, 'Client too slow');
      return;
    }
    const message = encoding.createEncoder();
    encoding.writeVarUint(message, 1);
    encoding.writeVarUint8Array(message, encodeAwarenessUpdate(awareness, ids));
    client.send(encoding.toUint8Array(message));
  }

  awareness.on(
    'update',
    ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }) => {
      const ids = [...added, ...updated, ...removed];
      // Include the origin so the provider receives its heartbeat even when alone.
      for (const client of sockets.clients) send(client, ids);
    },
  );

  return {
    publishLocal() {
      if (owners.size) publish?.(encodeAwarenessUpdate(awareness, [...owners.keys()]));
    },
    remote(bytes: Uint8Array) {
      applyAwarenessUpdate(awareness, bytes, 'remote');
    },
    sendCurrent(client: WebSocket) {
      send(client, [...awareness.getStates().keys()]);
    },
    receive(client: WebSocket, bytes: Uint8Array) {
      const decoder = decoding.createDecoder(bytes);
      const count = decoding.readVarUint(decoder);
      if (count > 16) throw new Error('Too many presence records');
      for (let index = 0; index < count; index++) {
        const id = decoding.readVarUint(decoder);
        const clock = decoding.readVarUint(decoder);
        const json = decoding.readVarString(decoder);
        if (!Number.isSafeInteger(id) || !Number.isSafeInteger(clock) || json.length > 4096)
          throw new Error('Invalid presence record');
        // Providers echo remote records. Ignore those rather than allowing a
        // connection to change or remove another participant's state.
        if (owners.has(id) && owners.get(id) !== client) continue;
        if (clientIds.has(client) && clientIds.get(client) !== id) continue;
        const state = JSON.parse(json);
        if (state === null && !clientIds.has(client)) continue;
        let normalized = null;
        if (state !== null) {
          const user = readUserProfile(state.user);
          if (!user) throw new Error('Invalid user profile');
          const selection = state.selection;
          if (selection != null && (!validPosition(selection.anchor) || !validPosition(selection.head)))
            throw new Error('Invalid cursor');
          normalized = selection == null ? { user } : { user, selection };
        }
        clientIds.set(client, id);
        owners.set(id, client);
        const update = encoding.createEncoder();
        encoding.writeVarUint(update, 1);
        encoding.writeVarUint(update, id);
        encoding.writeVarUint(update, clock);
        encoding.writeVarString(update, JSON.stringify(normalized));
        const payload = encoding.toUint8Array(update);
        applyAwarenessUpdate(awareness, payload, client);
        publish?.(payload);
      }
    },
    remove(client: WebSocket) {
      const id = clientIds.get(client);
      if (id !== undefined) {
        clientIds.delete(client);
        owners.delete(id);
        removeAwarenessStates(awareness, [id], client);
        publish?.(encodeAwarenessUpdate(awareness, [id]));
      }
    },
    destroy() {
      awareness.destroy();
      owners.clear();
      clientIds.clear();
    },
  };
}
