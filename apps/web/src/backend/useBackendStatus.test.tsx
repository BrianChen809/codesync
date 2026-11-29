import { act, renderHook, waitFor } from '@testing-library/react';
import { useBackendStatus } from './useBackendStatus';

const originalFetch = globalThis.fetch;
const fetchMock = jest.fn();
const healthyResponse = () => ({
  ok: true,
  json: async () => ({ status: 'ok', service: 'codesync-server' }),
});

beforeEach(() => {
  globalThis.fetch = fetchMock;
  fetchMock.mockReset();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  jest.useRealTimers();
});

test('detects backend loss and reconnects on the next successful check', async () => {
  jest.useFakeTimers();
  fetchMock.mockResolvedValueOnce(healthyResponse())
    .mockRejectedValueOnce(new Error('Server stopped'))
    .mockResolvedValue(healthyResponse());

  const { result } = renderHook(() => useBackendStatus());
  expect(result.current).toBe('checking');
  await act(async () => { await jest.advanceTimersByTimeAsync(0); });
  expect(result.current).toBe('connected');
  await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
  expect(result.current).toBe('unavailable');
  await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
  expect(result.current).toBe('connected');
});

test('does not call an unrelated or malformed response connected', async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ status: 'ok' }) });
  const { result } = renderHook(() => useBackendStatus());
  await waitFor(() => expect(result.current).toBe('unavailable'));
});

test('times out a stalled request and cancels work when removed', async () => {
  jest.useFakeTimers();
  fetchMock.mockImplementation((_url, { signal }: { signal: AbortSignal }) => (
    new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
    })
  ));
  const { result, unmount } = renderHook(() => useBackendStatus());
  await act(async () => { await jest.advanceTimersByTimeAsync(2500); });
  expect(result.current).toBe('unavailable');
  unmount();
  await act(async () => { await jest.advanceTimersByTimeAsync(10000); });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
