import { useEffect, useState } from 'react';

export type BackendStatus = 'checking' | 'connected' | 'unavailable';

export function useBackendStatus(): BackendStatus {
  const [status, setStatus] = useState<BackendStatus>('checking');

  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout>;
    let controller: AbortController;

    async function check() {
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      try {
        const response = await fetch('/api/health', {
          signal: controller.signal,
          cache: 'no-store',
        });
        if (!response.ok) throw new Error('Backend health check failed');
        const health = await response.json();
        if (health?.status !== 'ok' || health?.service !== 'codesync-server') {
          throw new Error('Unexpected backend response');
        }
        if (!stopped) setStatus('connected');
      } catch {
        if (!stopped) setStatus('unavailable');
      } finally {
        clearTimeout(timeout);
        if (!stopped) retry = setTimeout(check, 3000);
      }
    }

    void check();
    return () => {
      stopped = true;
      clearTimeout(retry);
      controller.abort();
    };
  }, []);

  return status;
}
