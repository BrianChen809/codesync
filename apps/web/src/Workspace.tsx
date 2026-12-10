import type { SaveStatus } from './editor/saving';
import { useEffect, useRef, useState } from 'react';
import { CodeEditor, type CodeEditorHandle, type SharingState } from './editor/CodeEditor';
import { fileName, initialCode } from './editor/sample';
import { useBackendStatus } from './backend/useBackendStatus';
import { PresencePanel } from './components/PresencePanel';
import { createSessionProfile, rememberProfile, type Participant } from './editor/presence';
import type { UserProfile } from '@codesync/protocol';

interface WorkspaceProps {
  user: { id: string; email: string };
  onLogout: () => Promise<void>;
  onRecoveryChange?: (text: string, unsaved: boolean) => void;
}

export function Workspace({ user, onLogout, onRecoveryChange }: WorkspaceProps) {
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const backendStatus = useBackendStatus();
  const connectionLabel = {
    checking: 'Checking backend...',
    connected: 'Backend connected',
    unavailable: 'Backend unavailable · retrying',
  }[backendStatus];
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('loading');
  const [code, setCode] = useState(initialCode);
  const [profile, setProfile] = useState(createSessionProfile);
  const [participants, setParticipants] = useState<Participant[]>([]);
  function updateProfile(value: UserProfile) { rememberProfile(value); setProfile(value); }
  const editor = useRef<CodeEditorHandle>(null);
  const [sharing, setSharing] = useState<SharingState>({ status: 'connecting', ready: false });
  const sharingLabel = {
    connecting: 'Connecting shared session...',
    syncing: 'Synchronizing document...',
    connected: 'Shared session connected',
    disconnected: 'Shared session offline · retrying',
  }[sharing.status];
  const edited = code !== initialCode;
  const unsaved = saveStatus !== 'saved' && saveStatus !== 'loading';
  useEffect(() => { onRecoveryChange?.(code, unsaved); }, [code, unsaved, onRecoveryChange]);
  async function logout() {
    if (unsaved && !window.confirm('Some edits are not confirmed saved. Download a copy first. Sign out anyway?')) return;
    setLoggingOut(true); setLogoutError('');
    try { await onLogout(); }
    catch { setLogoutError('Could not sign out. Check your connection and try again.'); }
    finally { setLoggingOut(false); }
  }

  useEffect(() => {
    if (saveStatus === 'saved' || saveStatus === 'loading') return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [saveStatus]);

  function resetSample() {
    if (!window.confirm('Reset the shared document to the sample for everyone?')) return;
    editor.current?.resetSample();
  }

  function downloadFile() {
    const url = URL.createObjectURL(new Blob([code], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="workspace">
      <a className="skip-link" href="#editor">Skip to editor</a>
      <header className="topbar">
        <div className="brand"><span className="brand-mark" aria-hidden="true">{'{ }'}</span>CodeSync</div>
        <span className="workspace-title">Shared demo workspace</span>
        <div className="account-controls"><span className="account-email" title={user.email}>{user.email}</span>
          <button className="button-secondary" onClick={() => { void logout(); }} disabled={loggingOut}>{loggingOut ? 'Signing out...' : 'Sign out'}</button></div>
      </header>

      <aside className="sidebar" aria-label="Workspace files">
        <div className="sidebar-label">EXPLORER</div>
        <div className="folder-name"><span aria-hidden="true">⌄</span> Getting started</div>
        <div className="file-item" aria-current="page">
          <span className="ts-icon" aria-hidden="true">TS</span>{fileName}
        </div>
        <div className="sidebar-note">
          <span className="eyebrow">YOUR WORKSPACE STARTS HERE</span>
          <p>One file. A place to build.</p>
          <span>All signed-in users share this document.</span>
        </div>
      </aside>

      <main className="main-panel" id="editor" tabIndex={-1}>
        {logoutError && <p role="alert" className="auth-error">{logoutError}</p>}
        <div className="editor-toolbar">
          <h1><span className="ts-icon" aria-hidden="true">TS</span>{fileName}</h1>
          <div className="editor-actions">
            <button className="button-secondary" onClick={resetSample} disabled={!sharing.ready || !edited}>Reset sample</button>
            <button className="button-primary" onClick={downloadFile} disabled={!sharing.ready}>Download file</button>
          </div>
        </div>
        <div className="breadcrumbs">Getting started <span aria-hidden="true">/</span> <span>{fileName}</span></div>
        <PresencePanel profile={profile} participants={participants} connected={sharing.status === 'connected'} onProfileChange={updateProfile} />
        <section className="editor-surface" aria-label="TypeScript editor">
          <CodeEditor ref={editor} profile={profile} onChange={setCode} onSaveChange={setSaveStatus} onSharingChange={setSharing} onParticipantsChange={setParticipants} />
        </section>
        <section className="session-panel" aria-labelledby="session-heading">
          <div className="panel-heading"><h2 id="session-heading">Workspace notes</h2><span>MILESTONE 03: ACCOUNTS</span></div>
          <p>Edit TypeScript with syntax highlighting and suggestions. Press <kbd>Ctrl</kbd> + <kbd>Space</kbd> to open suggestions.</p>
          <p className="muted">Open this page in two tabs to edit together. Changes are saved to local PostgreSQL. Wait for "Saved to database" before closing. Offline edits stay in this tab until reconnection; download a copy before leaving. Reset affects everyone. Code execution is not available yet.</p>
        </section>
      </main>

      <footer className="statusbar">
        <span className="session-status" data-connection={backendStatus} aria-live="polite">
          <span className="status-dot" aria-hidden="true" />{connectionLabel}
        </span>
        <span aria-live="polite">{sharingLabel}</span>
        <span role="status">{!sharing.ready ? 'Waiting for shared document' : { loading: 'Waiting for save confirmation', saving: 'Saving to database...', saved: 'Saved to database', offline: 'Offline: changes not confirmed saved' }[saveStatus]}</span>
        <span className="language-status">TypeScript <span>UTF-8</span></span>
      </footer>
    </div>
  );
}
