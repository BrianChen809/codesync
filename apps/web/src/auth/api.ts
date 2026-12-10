export interface Account { id: string; email: string }
export async function authRequest(action: string, body?: { email: string; password: string } | Record<string, never>, signal?: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(abort, 8000);
  try {
    const response = await fetch(`/api/auth/${action}`, {
      method: body ? 'POST' : 'GET', credentials: 'same-origin', signal: controller.signal,
      headers: body ? { 'Content-Type': 'application/json', 'X-CodeSync-Request': '1' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 204) return null;
    const data = await response.json().catch(() => { throw new Error('Could not read the server response. Try again.'); });
    if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Request failed. Try again.');
    if (data.user !== null && (typeof data.user?.id !== 'string' || typeof data.user?.email !== 'string')) {
      throw new Error('Unexpected server response. Try again.');
    }
    return data.user as Account | null;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('The request timed out. Try again.');
    if (error instanceof TypeError) throw new Error('Cannot reach CodeSync. Check that the backend is running.');
    throw error;
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', abort);
  }
}
