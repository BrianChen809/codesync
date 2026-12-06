import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import type { WebsocketProvider } from 'y-websocket';
import { trackSaving, type SaveStatus } from './saving';

test('saved status covers deletions, ignores old acknowledgments, and waits again after reconnecting', () => {
  const doc = new Y.Doc();
  const text = doc.getText('code');
  text.insert(0, 'hello goodbye');
  const listeners = new Map<string, (...args: any[]) => void>();
  const markers: number[] = [];
  const states: SaveStatus[] = [];
  const provider = {
    wsconnected: true, synced: true, messageHandlers: [] as any[],
    ws: { send(bytes: Uint8Array) {
      const decoder = decoding.createDecoder(bytes);
      expect(decoding.readVarUint(decoder)).toBe(4);
      markers.push(decoding.readVarUint(decoder));
    } },
    on: (event: string, handler: (...args: any[]) => void) => listeners.set(event, handler),
    off: (event: string) => listeners.delete(event),
  };
  const stop = trackSaving(doc, provider as unknown as WebsocketProvider, status => states.push(status));
  const ack = (id: number) => {
    const message = encoding.createEncoder(); encoding.writeVarUint(message, id);
    provider.messageHandlers[5](undefined, decoding.createDecoder(encoding.toUint8Array(message)));
  };
  listeners.get('sync')!(true);
  ack(markers.at(-1)!);
  expect(states.at(-1)).toBe('saved');
  text.delete(5, 8);
  expect(states.at(-1)).toBe('saving');
  const deletionMarker = markers.at(-1)!;
  text.insert(5, '!');
  ack(deletionMarker);
  expect(states.at(-1)).toBe('saving');
  ack(markers.at(-1)!);
  expect(states.at(-1)).toBe('saved');
  provider.wsconnected = false;
  listeners.get('status')!({ status: 'disconnected' });
  const oldMarker = markers.at(-1)!;
  text.insert(0, 'offline ');
  ack(oldMarker);
  expect(states.at(-1)).toBe('offline');
  provider.wsconnected = true;
  listeners.get('sync')!(true);
  expect(states.at(-1)).toBe('saving');
  ack(markers.at(-1)!);
  expect(states.at(-1)).toBe('saved');
  stop(); doc.destroy();
});
