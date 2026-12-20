import { trackSaving, type SaveStatus } from './saving';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { MonacoBinding } from 'y-monaco';
import { initialCode, type UserProfile } from '@codesync/protocol';
import { cursorStyles, getParticipants, type Participant } from './presence';
import * as monaco from 'monaco-editor/editor';
import 'monaco-editor/features/register.all';
import 'monaco-editor/languages/definitions/typescript/register';
import 'monaco-editor/languages/definitions/javascript/register';
import 'monaco-editor/languages/features/typescript/register';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import TypeScriptWorker from 'monaco-editor/languages/features/typescript/ts.worker?worker';

// Bundle workers locally rather than fetching editor code from a CDN.
self.MonacoEnvironment = {
  getWorker(_moduleId, label) {
    return label === 'typescript' || label === 'javascript' ? new TypeScriptWorker() : new EditorWorker();
  },
};

export interface SharingState {
  status: 'connecting' | 'syncing' | 'connected' | 'disconnected';
  ready: boolean;
}

export interface CodeEditorHandle {
  resetSample: () => void;
  restore: (text: string) => void;
}

interface CodeEditorProps {
  file: string;
  path: string;
  viewer: boolean;
  profile: UserProfile;
  onChange: (value: string) => void;
  onSaveChange: (status: SaveStatus) => void;
  onSharingChange: (state: SharingState) => void;
  onParticipantsChange: (participants: Participant[]) => void;
}

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  { file, path, viewer, profile, onChange, onSharingChange, onParticipantsChange, onSaveChange },
  ref,
) {
  const container = useRef<HTMLDivElement>(null);
  const changeHandler = useRef(onChange);
  const saveHandler = useRef(onSaveChange);
  saveHandler.current = onSaveChange;
  const sharingHandler = useRef(onSharingChange);
  const reset = useRef((_text: string) => {});
  const instance = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  useEffect(() => {
    const current = instance.current;
    const model = current?.getModel();
    if (model) {
      monaco.editor.setModelLanguage(model, path.endsWith('.js') ? 'javascript' : 'typescript');
      current?.updateOptions({ ariaLabel: 'Code editor for ' + path });
    }
  }, [path]);
  const profileRef = useRef(profile);
  const participantsHandler = useRef(onParticipantsChange);
  const publishProfile = useRef<((value: UserProfile) => void) | null>(null);
  profileRef.current = profile;
  participantsHandler.current = onParticipantsChange;
  changeHandler.current = onChange;
  sharingHandler.current = onSharingChange;
  useImperativeHandle(
    ref,
    () => ({ resetSample: () => reset.current(initialCode), restore: (text) => reset.current(text) }),
    [],
  );
  useEffect(() => {
    publishProfile.current?.(profile);
  }, [profile]);

  useEffect(() => {
    if (!container.current) return;

    const doc = new Y.Doc();
    const text = doc.getText('code');
    const model = monaco.editor.createModel('', path.endsWith('.js') ? 'javascript' : 'typescript');
    // Yjs stores LF text. Monaco defaults to CRLF on Windows, which would count
    // an extra character per line and send edits at the wrong shared offset.
    model.setEOL(monaco.editor.EndOfLineSequence.LF);
    const editor = monaco.editor.create(container.current, {
      model,
      theme: 'vs-dark',
      automaticLayout: true,
      readOnly: true,
      editContext: false,
      fontSize: 15,
      fontFamily: 'Consolas, "SFMono-Regular", monospace',
      lineHeight: 25,
      minimap: { enabled: false },
      padding: { top: 24, bottom: 24 },
      scrollBeyondLastLine: false,
      tabSize: 2,
      ariaLabel: 'Code editor for ' + path,
    });
    instance.current = editor;
    let ready = false;
    let active = true;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const provider = new WebsocketProvider(`${protocol}//${window.location.host}/collaboration`, file, doc, {
      connect: false,
      disableBc: true,
      maxBackoffTime: 3000,
    });
    const stopSaving = trackSaving(doc, provider, (status) => {
      if (active) saveHandler.current(status);
    });
    publishProfile.current = (value) => provider.awareness.setLocalStateField('user', value);
    publishProfile.current(profileRef.current);
    const binding = new MonacoBinding(text, model, new Set([editor]), provider.awareness);
    const style = document.createElement('style');
    document.head.append(style);
    let previousStyles = '';
    let previousRoster = '';
    const updateParticipants = () => {
      if (!active) return;
      const participants = getParticipants(provider.awareness);
      const styles = cursorStyles(participants);
      if (styles !== previousStyles) {
        style.textContent = styles;
        previousStyles = styles;
      }
      const visible = provider.wsconnected && provider.synced ? participants : [];
      const roster = JSON.stringify(visible);
      // Cursor movement belongs to Monaco; only membership/profile changes need
      // a React roster update or replacement stylesheet.
      if (roster !== previousRoster) {
        participantsHandler.current(visible);
        previousRoster = roster;
      }
    };
    provider.awareness.on('change', updateParticipants);
    const resetOrigin = {};
    const undo = new Y.UndoManager(text, { trackedOrigins: new Set([binding, resetOrigin]) });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyZ, () => {
      if (!viewer) undo.undo();
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyZ, () => {
      if (!viewer) undo.redo();
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyY, () => {
      if (!viewer) undo.redo();
    });
    const notifyText = () => changeHandler.current(text.toString());
    text.observe(notifyText);

    provider.on('connection-error', () => {
      if (active) window.dispatchEvent(new Event('codesync-check-session'));
    });
    provider.on('connection-close', (event: CloseEvent | null) => {
      if (active && event?.code === 4003) {
        editor.updateOptions({ readOnly: true });
        window.dispatchEvent(new Event('codesync-access-changed'));
      }
      if (active && event?.code === 4001) {
        editor.updateOptions({ readOnly: true });
        provider.disconnect();
        window.dispatchEvent(new Event('codesync-session-ended'));
      }
    });
    provider.on('status', ({ status }) => {
      if (!active) return;
      if (status === 'connected') publishProfile.current?.(profileRef.current);
      sharingHandler.current({ status: status === 'connected' ? 'syncing' : status, ready });
      updateParticipants();
    });
    provider.on('sync', (synced) => {
      if (!active) return;
      if (synced) {
        ready = true;
        editor.updateOptions({ readOnly: viewer });
        notifyText();
      }
      sharingHandler.current({
        status: synced ? 'connected' : provider.wsconnected ? 'syncing' : 'disconnected',
        ready,
      });
      updateParticipants();
    });
    reset.current = (value) => {
      if (!ready || viewer) return;
      undo.stopCapturing();
      doc.transact(() => {
        text.delete(0, text.length);
        text.insert(0, value);
      }, resetOrigin);
      undo.stopCapturing();
    };
    // StrictMode immediately mounts/cleans up once in development. Do not open
    // a socket for that discarded instance or notify React after cleanup.
    queueMicrotask(() => {
      if (active) provider.connect();
    });

    return () => {
      active = false;
      reset.current = () => {};
      publishProfile.current = null;
      provider.awareness.off('change', updateParticipants);
      stopSaving();
      provider.destroy();
      provider.awareness.destroy();
      text.unobserve(notifyText);
      undo.destroy();
      binding.destroy();
      instance.current = null;
      editor.dispose();
      model.dispose();
      doc.destroy();
      style.remove();
    };
  }, [file, viewer]);

  return <div className="monaco-container" ref={container} />;
});
