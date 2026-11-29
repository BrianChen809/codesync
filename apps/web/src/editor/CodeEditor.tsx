import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { MonacoBinding } from 'y-monaco';
import { documentName, initialCode } from '@codesync/protocol';
import * as monaco from 'monaco-editor/editor';
import 'monaco-editor/features/register.all';
import 'monaco-editor/languages/definitions/typescript/register';
import 'monaco-editor/languages/features/typescript/register';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import TypeScriptWorker from 'monaco-editor/languages/features/typescript/ts.worker?worker';

// Bundle workers locally rather than fetching editor code from a CDN.
self.MonacoEnvironment = {
  getWorker(_moduleId, label) {
    return label === 'typescript' || label === 'javascript'
      ? new TypeScriptWorker()
      : new EditorWorker();
  },
};

export interface SharingState {
  status: 'connecting' | 'syncing' | 'connected' | 'disconnected';
  ready: boolean;
}

export interface CodeEditorHandle { resetSample: () => void }

interface CodeEditorProps {
  onChange: (value: string) => void;
  onSharingChange: (state: SharingState) => void;
}

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(function CodeEditor(
  { onChange, onSharingChange }, ref,
) {
  const container = useRef<HTMLDivElement>(null);
  const changeHandler = useRef(onChange);
  const sharingHandler = useRef(onSharingChange);
  const reset = useRef(() => {});
  changeHandler.current = onChange;
  sharingHandler.current = onSharingChange;
  useImperativeHandle(ref, () => ({ resetSample: () => reset.current() }), []);

  useEffect(() => {
    if (!container.current) return;

    const doc = new Y.Doc();
    const text = doc.getText('code');
    const model = monaco.editor.createModel('', 'typescript');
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
      ariaLabel: 'Code editor for main.ts',
    });
    const binding = new MonacoBinding(text, model, new Set([editor]));
    const resetOrigin = {};
    const undo = new Y.UndoManager(text, { trackedOrigins: new Set([binding, resetOrigin]) });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyZ, () => undo.undo());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyZ, () => undo.redo());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyY, () => undo.redo());
    const notifyText = () => changeHandler.current(text.toString());
    text.observe(notifyText);

    let ready = false;
    let active = true;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const provider = new WebsocketProvider(
      `${protocol}//${window.location.host}/collaboration`, documentName, doc,
      { connect: false, disableBc: true, maxBackoffTime: 3000 },
    );
    provider.on('status', ({ status }) => {
      if (active) sharingHandler.current({ status: status === 'connected' ? 'syncing' : status, ready });
    });
    provider.on('sync', (synced) => {
      if (!active) return;
      if (synced) {
        ready = true;
        editor.updateOptions({ readOnly: false });
        notifyText();
      }
      sharingHandler.current({
        status: synced ? 'connected' : provider.wsconnected ? 'syncing' : 'disconnected', ready,
      });
    });
    reset.current = () => {
      if (!ready) return;
      undo.stopCapturing();
      doc.transact(() => {
        text.delete(0, text.length);
        text.insert(0, initialCode);
      }, resetOrigin);
      undo.stopCapturing();
    };
    // StrictMode immediately mounts/cleans up once in development. Do not open
    // a socket for that discarded instance or notify React after cleanup.
    queueMicrotask(() => { if (active) provider.connect(); });

    return () => {
      active = false;
      reset.current = () => {};
      provider.destroy();
      provider.awareness.destroy();
      text.unobserve(notifyText);
      undo.destroy();
      binding.destroy();
      editor.dispose();
      model.dispose();
      doc.destroy();
    };
  }, []);

  return <div className="monaco-container" ref={container} />;
});
