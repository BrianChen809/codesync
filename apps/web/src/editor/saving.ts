import * as Y from 'yjs';
import type { WebsocketProvider } from 'y-websocket';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import { messageSaveCheckpoint, messageSaved } from '@codesync/protocol';

export type SaveStatus = 'loading' | 'saving' | 'saved' | 'offline';

// Ordered barriers acknowledge all earlier frames, including deletion-only edits.
// A state vector alone cannot prove that a deletion was saved.
export function trackSaving(doc: Y.Doc, provider: WebsocketProvider, report: (status: SaveStatus) => void) {
  let next = 0;
  let waiting: number | null = null;
  let alive = true;
  const checkpoint = () => {
    if (!provider.wsconnected || !provider.synced) { waiting = null; report('offline'); return; }
    const message = encoding.createEncoder();
    waiting = ++next;
    encoding.writeVarUint(message, messageSaveCheckpoint);
    encoding.writeVarUint(message, waiting);
    report('saving');
    provider.ws?.send(encoding.toUint8Array(message));
  };
  provider.messageHandlers[messageSaved] = (_encoder, decoder) => {
    const acknowledged = decoding.readVarUint(decoder);
    if (alive && provider.wsconnected && acknowledged === waiting) {
      waiting = null;
      report('saved');
    }
  };
  const update = (_bytes: Uint8Array, origin: unknown) => {
    if (origin !== provider) checkpoint();
  };
  const sync = (synced: boolean) => { if (synced) checkpoint(); };
  const status = ({ status }: { status: string }) => {
    if (status !== 'connected') { waiting = null; report('offline'); }
  };
  // The provider's update listener sends the edit before our checkpoint listener.
  doc.on('update', update);
  provider.on('sync', sync);
  provider.on('status', status);
  return () => {
    alive = false;
    doc.off('update', update);
    provider.off('sync', sync);
    provider.off('status', status);
  };
}
