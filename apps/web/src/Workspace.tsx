import type { SaveStatus } from './editor/saving';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CodeEditor, type CodeEditorHandle, type SharingState } from './editor/CodeEditor';
import { Explorer, History, request, useProjects } from './Projects';
import { initialCode } from './editor/sample';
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
  const [unsaved, setUnsaved] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const state = useProjects(user.id, unsaved);
  const { file, project, loaded } = state;
  const [interrupted, setInterrupted] = useState<string | null>(null);
  const [backup, setBackup] = useState('');
  const remember = useCallback(
    (value: string, dirty: boolean) => {
      setUnsaved(dirty);
      setBackup(dirty ? value : '');
      onRecoveryChange?.(value, dirty);
    },
    [onRecoveryChange],
  );
  const previousRole = useRef(project?.role);
  useEffect(() => {
    if (previousRole.current && previousRole.current !== 'viewer' && project?.role === 'viewer' && unsaved)
      setInterrupted(backup);
    previousRole.current = project?.role;
  }, [project?.role, unsaved, backup]);
  async function logout() {
    if (
      unsaved &&
      !window.confirm('Some edits are not confirmed saved. Download a copy first. Sign out anyway?')
    )
      return;
    setLoggingOut(true);
    setLogoutError('');
    try {
      await onLogout();
    } catch {
      setLogoutError('Could not sign out. Check your connection and try again.');
    } finally {
      setLoggingOut(false);
    }
  }

  useEffect(() => {
    if (!unsaved && interrupted === null) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [unsaved, interrupted]);

  return (
    <div className="workspace">
      <a className="skip-link" href="#editor">
        Skip to editor
      </a>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            {'{ }'}
          </span>
          CodeSync
        </div>
        <button className="mobile button-secondary" onClick={() => setDrawer(true)}>
          Files
        </button>
        <span className="workspace-title">{project?.name}</span>
        <div className="account-controls">
          <span className="account-email" title={user.email}>
            {user.email}
          </span>
          <button
            className="button-secondary"
            onClick={() => {
              void logout();
            }}
            disabled={loggingOut}
          >
            {loggingOut ? 'Signing out...' : 'Sign out'}
          </button>
        </div>
      </header>

      {drawer && <button className="scrim" onClick={() => setDrawer(false)} aria-label="Dismiss explorer" />}
      <aside className={'sidebar' + (drawer ? ' open' : '')} aria-label="Workspace files">
        <Explorer state={state} close={() => setDrawer(false)} dirty={unsaved} />
      </aside>
      {interrupted !== null && (
        <aside className="recovery-banner">
          Your editing access changed. Save your previous local copy.
          <a
            href={'data:text/plain;charset=utf-8,' + encodeURIComponent(interrupted)}
            download="recovery.txt"
          >
            Download copy
          </a>
          <button className="button-secondary" onClick={() => setInterrupted(null)}>
            Dismiss
          </button>
        </aside>
      )}
      {logoutError && (
        <p role="alert" className="auth-error floating">
          {logoutError}
        </p>
      )}
      {file && project ? (
        <DocumentView
          key={file.id + project.role}
          file={file.id}
          fileName={file.path}
          viewer={project.role === 'viewer'}
          onRecoveryChange={remember}
          backendStatus={backendStatus}
          connectionLabel={connectionLabel}
        />
      ) : (
        <main className="empty" id="editor">
          <h1>
            {!loaded
              ? 'Opening workspace…'
              : project
                ? 'Choose a file or create one'
                : 'Workspace unavailable'}
          </h1>
          <p className="muted">{state.issue || 'Select a workspace in Files.'}</p>
          {unsaved && (
            <a href={'data:text/plain;charset=utf-8,' + encodeURIComponent(backup)} download="recovery.txt">
              Download unsaved changes
            </a>
          )}
          <button className="button-secondary" onClick={() => state.select('shared', 'main')}>
            Open shared playground
          </button>
        </main>
      )}
    </div>
  );
}

function DocumentView({
  file,
  fileName,
  viewer,
  onRecoveryChange,
  backendStatus,
  connectionLabel,
}: {
  file: string;
  fileName: string;
  viewer: boolean;
  onRecoveryChange: (value: string, dirty: boolean) => void;
  backendStatus: string;
  connectionLabel: string;
}) {
  const [history, setHistory] = useState(false);
  const [output, setOutput] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  async function run() {
    const controller = new AbortController();
    job.current = controller;
    setRunning(true);
    setOutput('Running ' + fileName + '…');
    try {
      const result = await request<{ status: string; output: string }>(
        '/run',
        { file, code },
        controller.signal,
      );
      setOutput(result.output + (result.output ? '\n' : '') + '[' + result.status + ']');
    } catch (e) {
      setOutput(
        controller.signal.aborted ? 'Stopped' : e instanceof Error ? e.message : 'Runner unavailable',
      );
    } finally {
      setRunning(false);
      job.current = null;
    }
  }
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('loading');
  const [code, setCode] = useState(file === 'main' ? initialCode : '');
  const [profile, setProfile] = useState(createSessionProfile);
  useEffect(() => rememberProfile(profile), [profile]);
  const [participants, setParticipants] = useState<Participant[]>([]);
  function updateProfile(value: UserProfile) {
    setProfile(value);
  }
  const editor = useRef<CodeEditorHandle>(null);
  const [sharing, setSharing] = useState<SharingState>({ status: 'connecting', ready: false });
  const sharingLabel = {
    connecting: 'Connecting shared session...',
    syncing: 'Synchronizing document...',
    connected: 'Shared session connected',
    disconnected: 'Shared session offline · retrying',
  }[sharing.status];
  const edited = code !== initialCode;
  const unsaved = sharing.ready && !viewer && saveStatus !== 'saved' && saveStatus !== 'loading';
  useEffect(() => {
    onRecoveryChange?.(code, unsaved);
  }, [code, unsaved, onRecoveryChange]);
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
    <>
      <main className="main-panel" id="editor" tabIndex={-1}>
        <div className="editor-toolbar">
          <h1>
            <span className="ts-icon" aria-hidden="true">
              {fileName.slice(-2).toUpperCase()}
            </span>
            {fileName}
          </h1>
          <div className="editor-actions">
            {viewer && <span className="muted">Read only</span>}
            {file === 'main' && (
              <button className="button-secondary" onClick={resetSample} disabled={!sharing.ready || !edited}>
                Reset sample
              </button>
            )}
            <button className="button-secondary" disabled={!sharing.ready} onClick={() => setHistory(true)}>
              History
            </button>
            <button className="button-secondary" onClick={downloadFile} disabled={!sharing.ready}>
              Download file
            </button>
            {!viewer && (
              <button
                className="button-primary"
                disabled={!sharing.ready}
                onClick={() => (running ? job.current?.abort() : void run())}
              >
                {running ? 'Stop' : '▶ Run'}
              </button>
            )}
          </div>
        </div>
        {history && (
          <History
            file={file}
            close={() => setHistory(false)}
            editable={!viewer && saveStatus === 'saved'}
            restore={(value) => editor.current?.restore(value)}
          />
        )}
        <PresencePanel
          profile={profile}
          participants={participants}
          connected={sharing.status === 'connected'}
          onProfileChange={updateProfile}
        />
        <section className="editor-surface" aria-label={fileName + ' editor'}>
          <CodeEditor
            file={file}
            path={fileName}
            viewer={viewer}
            ref={editor}
            profile={profile}
            onChange={setCode}
            onSaveChange={setSaveStatus}
            onSharingChange={setSharing}
            onParticipantsChange={setParticipants}
          />
        </section>
        {output !== null && (
          <section className="console" aria-label="Output">
            <header>
              <h2>OUTPUT · Node.js</h2>
              <button disabled={running} onClick={() => setOutput(null)} className="button-secondary">
                Close output
              </button>
            </header>
            <pre aria-live="polite">{output}</pre>
          </section>
        )}
      </main>

      <footer className="statusbar">
        <span className="session-status" data-connection={backendStatus} aria-live="polite">
          <span className="status-dot" aria-hidden="true" />
          {connectionLabel}
        </span>
        <span aria-live="polite">{sharingLabel}</span>
        <span role="status">
          {!sharing.ready
            ? 'Waiting for shared document'
            : {
                loading: 'Waiting for save confirmation',
                saving: 'Saving to database...',
                saved: 'Saved to database',
                offline: 'Offline: changes not confirmed saved',
              }[saveStatus]}
        </span>
        <span className="language-status">
          {fileName.endsWith('.js') ? 'JavaScript' : 'TypeScript'} <span>UTF-8</span>
        </span>
      </footer>
    </>
  );
}
