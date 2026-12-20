import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

type FileEntry = { id: string; path: string; archived: boolean };
type Member = { email: string; role: string };
type Project = { id: string; name: string; role: string; files: FileEntry[]; members: Member[] };
type Selection = { project: string; file: string };
export const playground: Project = {
  id: 'shared',
  name: 'Shared playground',
  role: 'editor',
  files: [{ id: 'main', path: 'main.ts', archived: false }],
  members: [],
};

export async function request<T>(path: string, data?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/api/projects' + path, {
    method: data ? 'POST' : 'GET',
    headers: { 'X-CodeSync-Request': '1', 'Content-Type': 'application/json' },
    body: data ? JSON.stringify(data) : undefined,
    signal: signal ?? AbortSignal.timeout(8000),
  });
  if (response.status === 401) window.dispatchEvent(new Event('codesync-session-ended'));
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error ?? 'Cannot access this resource. Check your permissions.');
  }
  return response.json();
}

export function useProjects(account: string, dirty: boolean) {
  const key = 'codesync-selection-' + account;
  const [selection, setSelection] = useState<Selection>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(key) ?? 'null') ?? { project: 'shared', file: 'main' };
    } catch {
      return { project: 'shared', file: 'main' };
    }
  });
  const [items, setItems] = useState<Project[]>([playground]);
  const [loaded, setLoaded] = useState(false);
  const [issue, setIssue] = useState('');
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const ticket = ++sequence.current;
    try {
      const result = await request<Project[]>('');
      if (ticket === sequence.current) {
        setItems([playground, ...result]);
        setLoaded(true);
        setIssue('');
      }
    } catch {
      if (ticket === sequence.current) setIssue('Workspace list offline. Retrying…');
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 3500);
    window.addEventListener('focus', refresh);
    window.addEventListener('codesync-access-changed', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('codesync-access-changed', refresh);
      sequence.current++;
    };
  }, [refresh]);
  const project = items.find((item) => item.id === selection.project);
  const active = project?.files.filter((item) => !item.archived) ?? [];
  const file = selection.file ? active.find((item) => item.id === selection.file) : active[0];
  function select(project: string, file = '') {
    if (dirty && !window.confirm('This tab has unconfirmed changes. Download a copy first. Leave anyway?'))
      return;
    const next = { project, file };
    setSelection(next);
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* Storage may be blocked. */
    }
  }
  useEffect(() => {
    if (file && !selection.file) {
      const next = { project: selection.project, file: file.id };
      setSelection(next);
      try {
        sessionStorage.setItem(key, JSON.stringify(next));
      } catch {}
    }
  }, [selection, file]);
  return { items, project, file, active, select, refresh, loaded, issue };
}

export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog ref={dialog} onCancel={close} aria-label={title}>
      <header>
        <h2>{title}</h2>
        <button className="button-secondary" onClick={close} aria-label="Close">
          ×
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function Explorer({
  state,
  close,
  dirty,
}: {
  state: ReturnType<typeof useProjects>;
  close: () => void;
  dirty: boolean;
}) {
  const { items, project, file, active, select, refresh, issue } = state;
  const [mode, setMode] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const privateRoom = project && project.id !== 'shared';
  const owner = project?.role === 'owner';
  const editable = privateRoom && project.role !== 'viewer';
  const archived = project?.files.filter((entry) => entry.archived) ?? [];
  const titles: Record<string, string> = {
    create: 'New workspace',
    renameProject: 'Rename workspace',
    add: 'New file',
    rename: 'Rename file',
    share: 'Share workspace',
    archive: 'Move to trash',
    recover: 'Trash',
  };
  function open(action: string) {
    setMode(action);
    setError('');
  }
  async function save(values: Record<string, string>, upload?: File) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      if (upload) {
        if (upload.size > 65536) throw new Error('Choose a file up to 64 KiB.');
        values.source = new TextDecoder('utf-8', { fatal: true }).decode(await upload.arrayBuffer());
      }
      const result = await request<Partial<Selection>>('', {
        project: project?.id,
        file: file?.id,
        action: mode,
        ...values,
      });
      await refresh();
      if (mode === 'create' || mode === 'add' || mode === 'archive' || mode === 'recover') {
        select(result.project ?? project!.id, result.file ?? (mode === 'recover' ? values.file : ''));
        close();
      }
      if (mode !== 'share') setMode('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save.');
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <div className="rail-heading">
        <strong>WORKSPACE</strong>
        <button onClick={close} className="mobile">
          Close
        </button>
      </div>
      <select
        aria-label="Workspace"
        value={project?.id ?? ''}
        onChange={(event) => {
          select(event.target.value);
          close();
        }}
      >
        {!project && (
          <option value="" disabled>
            Choose workspace
          </option>
        )}
        {items.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      <div className="rail-actions">
        <button onClick={() => open('create')}>+ Workspace</button>
        {owner && (
          <>
            <button onClick={() => open('share')}>Share</button>
            <button onClick={() => open('renameProject')}>Rename workspace</button>
          </>
        )}
      </div>
      {issue && <p className="auth-error">{issue}</p>}
      {project && (
        <>
          <div className="rail-heading">
            <strong>EXPLORER</strong>
            {editable && <button onClick={() => open('add')}>+ File</button>}
          </div>
          {!active.length && <p className="muted">No files yet</p>}
          {active.map((entry) => (
            <button
              key={entry.id}
              className="entry"
              aria-current={entry.id === file?.id ? 'page' : undefined}
              onClick={() => {
                if (file?.id !== entry.id) select(project.id, entry.id);
                close();
              }}
            >
              <span className="ts-icon">{entry.path.slice(-2).toUpperCase()}</span>
              {entry.path}
            </button>
          ))}
          {editable && (
            <div className="rail-actions">
              {file && (
                <>
                  <button onClick={() => open('rename')}>Rename / move</button>
                  <button disabled={dirty} onClick={() => open('archive')}>
                    Delete
                  </button>
                </>
              )}
              {!!archived.length && (
                <button onClick={() => open('recover')}>Trash ({archived.length})</button>
              )}
            </div>
          )}
          <div className="access">
            {privateRoom
              ? 'Private workspace · ' + project.role
              : 'Everyone signed in can edit this file. Create a workspace for private files.'}
          </div>
        </>
      )}
      {mode && (
        <Modal title={titles[mode]} close={() => setMode('')}>
          {mode === 'share' && (
            <>
              <p className="muted">Grant access to another registered account.</p>
              {project?.members.map((member) => (
                <div className="member" key={member.email}>
                  <span>{member.email}</span>
                  <select
                    aria-label={'Role for ' + member.email}
                    value={member.role}
                    disabled={pending}
                    onChange={(event) => void save({ email: member.email, role: event.target.value })}
                  >
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                    <option value="remove">Remove</option>
                  </select>
                </div>
              ))}
            </>
          )}
          {mode === 'recover' ? (
            archived.map((entry) => (
              <div key={entry.id} className="member">
                {entry.path}
                <button
                  className="button-primary"
                  disabled={pending}
                  onClick={() => void save({ file: entry.id })}
                >
                  Recover
                </button>
              </div>
            ))
          ) : (
            <form
              className="auth-form"
              onSubmit={(event) => {
                event.preventDefault();
                const form = event.currentTarget;
                const upload = form.querySelector<HTMLInputElement>('input[type=file]')?.files?.[0];
                void save(Object.fromEntries(new FormData(form)) as Record<string, string>, upload);
              }}
            >
              {mode === 'share' ? (
                <>
                  <label>
                    Email
                    <input type="email" name="email" required />
                  </label>
                  <select aria-label="Access level" name="role">
                    <option value="viewer">Viewer</option>
                    <option value="editor">Editor</option>
                  </select>
                </>
              ) : mode === 'archive' ? (
                <p>Move {file?.path} to the shared trash? You can recover it later.</p>
              ) : (
                <label>
                  {mode === 'create' || mode === 'renameProject' ? 'Workspace name' : 'File path'}
                  <input
                    name="name"
                    required
                    autoFocus
                    defaultValue={
                      mode === 'rename' ? file?.path : mode === 'renameProject' ? project?.name : ''
                    }
                    placeholder={
                      mode === 'create' || mode === 'renameProject' ? 'My project' : 'src/helpers.ts'
                    }
                  />
                </label>
              )}
              {mode === 'add' && (
                <label>
                  Import a local file (optional)
                  <input type="file" accept=".ts,.js" onChange={event => {
                    const input = event.currentTarget;
                    const path = input.form?.elements.namedItem('name') as HTMLInputElement;
                    if (input.files?.[0]) path.value = input.files[0].name;
                  }} />
                </label>
              )}
              <button className="button-primary" disabled={pending}>
                {pending
                  ? 'Saving…'
                  : mode === 'share'
                    ? 'Grant access'
                    : mode === 'archive'
                      ? 'Move to trash'
                      : 'Save'}
              </button>
            </form>
          )}
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
        </Modal>
      )}
    </>
  );
}

type Version = { id: string; date: string; text: string };
export function History({
  file,
  close,
  restore,
  editable,
}: {
  file: string;
  close: () => void;
  restore: (text: string) => void;
  editable: boolean;
}) {
  const [versions, setVersions] = useState<Version[]>([]);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    request<Version[]>('/history/' + file)
      .then(setVersions)
      .catch(() => setError('Could not load history. Reopen to retry.'));
  }, [file]);
  const selected = versions[index];
  return (
    <Modal title="File history" close={close}>
      {!selected ? (
        <p>{error || 'Loading versions…'}</p>
      ) : (
        <>
          <select aria-label="Saved version" value={index} onChange={(e) => setIndex(Number(e.target.value))}>
            {versions.map((v, i) => (
              <option key={v.id} value={i}>
                {i === 0 ? 'Latest · ' : ''}
                {v.id === '0' ? v.date : new Date(v.date).toLocaleString() + ' · #' + v.id}
              </option>
            ))}
          </select>
          <pre>{selected.text || '(empty file)'}</pre>
          {editable && (
            <button
              className="button-primary"
              onClick={() => {
                if (
                  confirm(
                    'Replace the current shared text with this version? The change will be saved for everyone.',
                  )
                ) {
                  restore(selected.text);
                  close();
                }
              }}
            >
              Restore version
            </button>
          )}
        </>
      )}
    </Modal>
  );
}
