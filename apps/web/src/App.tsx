import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Workspace } from './Workspace';
import { authRequest, type Account } from './auth/api';

export function App() {
  const [user, setUser] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [initialError, setInitialError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState('');
  const [recovery, setRecovery] = useState<string | null>(null);
  const snapshot = useRef({ text: '', unsaved: false });
  const remember = useCallback((text: string, unsaved: boolean) => { snapshot.current = { text, unsaved }; }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setInitialError('');
    authRequest('session', undefined, controller.signal).then(account => {
      if (!controller.signal.aborted) { setUser(account); setLoading(false); }
    }).catch(() => {
      if (!controller.signal.aborted) { setInitialError('Cannot reach CodeSync. Start the backend, then try again.'); setLoading(false); }
    });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => {
    const ended = () => {
      if (snapshot.current.unsaved) setRecovery(snapshot.current.text);
      setUser(null); setNotice('Your session ended. Sign in again to continue.');
    };
    window.addEventListener('codesync-session-ended', ended);
    return () => window.removeEventListener('codesync-session-ended', ended);
  }, []);
  useEffect(() => {
    if (!user) return;
    let pending: AbortController | null = null;
    const check = () => {
      if (pending) return;
      const controller = new AbortController(); pending = controller;
      void authRequest('session', undefined, controller.signal).then(account => {
        if (!controller.signal.aborted && account?.id !== user.id) window.dispatchEvent(new Event('codesync-session-ended'));
      }).catch(() => { /* Transport failures keep the local copy available for recovery. */ })
        .finally(() => { if (pending === controller) pending = null; });
    };
    window.addEventListener('focus', check);
    window.addEventListener('codesync-check-session', check);
    return () => {
      pending?.abort();
      window.removeEventListener('focus', check);
      window.removeEventListener('codesync-check-session', check);
    };
  }, [user]);
  useEffect(() => {
    if (recovery === null) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [recovery]);
  async function logout() {
    await authRequest('logout', {});
    if (snapshot.current.unsaved) setRecovery(snapshot.current.text);
    setUser(null); setNotice('You have signed out.');
  }
  function downloadRecovery() {
    const url = URL.createObjectURL(new Blob([recovery ?? ''], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = 'main-unsaved.ts'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const recoveryNotice = recovery !== null && <aside className="recovery-banner" aria-label="Unsaved recovery copy">
    <span>Your previous session has a local recovery copy. Download it before closing this page.</span>
    <button className="button-secondary" onClick={downloadRecovery}>Download recovery copy</button>
    <button className="button-secondary" onClick={() => { if (window.confirm('Discard the local recovery copy?')) setRecovery(null); }}>Discard copy</button>
  </aside>;
  if (user) return <><Workspace user={user} onLogout={logout} onRecoveryChange={remember} />{recoveryNotice}</>;
  return <main className="auth-page">
    <section className="auth-card" aria-label="Account access">
      <div className="brand"><span className="brand-mark" aria-hidden="true">{'{ }'}</span>CodeSync</div>
      {loading ? <p role="status">Checking your session...</p> : initialError ? <>
        <p role="alert" className="auth-error">{initialError}</p>
        <button className="button-primary" onClick={() => setAttempt(value => value + 1)}>Try again</button>
      </> : <>
        {notice && <p role="status">{notice}</p>}
        <AccountForm onAuthenticated={account => { setUser(account); setNotice(''); }} />
      </>}
    </section>
    {recoveryNotice}
  </main>;
}

function AccountForm({ onAuthenticated }: { onAuthenticated: (account: Account) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const controller = new AbortController(); request.current = controller;
    setPending(true); setError('');
    try {
      const account = await authRequest(mode, { email, password }, controller.signal);
      if (!controller.signal.aborted && account) { setPassword(''); onAuthenticated(account); }
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Could not sign in. Try again.');
    } finally { if (!controller.signal.aborted) setPending(false); }
  }
  return <>
    <h1>{mode === 'login' ? 'Sign in to CodeSync' : 'Create your account'}</h1>
    <p className="muted">Write, run and review code together. Start in the shared playground or create a private workspace.</p>
    <form className="auth-form" onSubmit={event => { void submit(event); }}>
      <label htmlFor="account-email">Email</label>
      <input id="account-email" type="email" autoComplete="username" maxLength={254} required value={email} onChange={event => setEmail(event.target.value)} disabled={pending} />
      <label htmlFor="account-password">Password</label>
      <input id="account-password" type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} minLength={12} maxLength={128} required value={password} onChange={event => setPassword(event.target.value)} disabled={pending} aria-describedby="password-guidance" />
      <span id="password-guidance" className="muted">Use 12–128 characters. A long, unique passphrase works well.</span>
      {error && <p role="alert" className="auth-error">{error}</p>}
      <button className="button-primary" disabled={pending}>{pending ? 'Please wait...' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
    </form>
    <button className="auth-switch" disabled={pending} onClick={() => {
      setMode(mode === 'login' ? 'register' : 'login'); setError(''); setPassword('');
    }}>{mode === 'login' ? 'New here? Create an account' : 'Already registered? Sign in'}</button>
  </>;
}
