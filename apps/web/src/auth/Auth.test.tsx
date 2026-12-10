import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../App';

jest.mock('../Workspace', () => ({ Workspace: ({ user, onLogout }: { user: { email: string }; onLogout: () => Promise<void> }) =>
  <div>Workspace for {user.email}<button onClick={() => { void onLogout(); }}>Sign out</button></div> }));
const account = { id: 'account-id', email: 'student@example.test' };
function response(body: object, status = 200) {
  return { ok: status < 400, status, json: async () => body } as Response;
}
afterEach(() => jest.restoreAllMocks());

test('submits signup credentials, enters the workspace and logs out through the API', async () => {
  const fetchMock = jest.fn()
    .mockResolvedValueOnce(response({ user: null }))
    .mockResolvedValueOnce(response({ user: account }, 201))
    .mockResolvedValueOnce(response({}, 204));
  global.fetch = fetchMock;
  render(<App />);
  await screen.findByRole('heading', { name: 'Sign in to CodeSync' });
  fireEvent.click(screen.getByRole('button', { name: 'New here? Create an account' }));
  fireEvent.change(screen.getByLabelText('Email', { exact: true }), { target: { value: account.email } });
  fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: 'a long testing passphrase' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Create account' }).closest('form')!);
  await screen.findByText(`Workspace for ${account.email}`);
  expect(fetchMock.mock.calls[1][0]).toBe('/api/auth/register');
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ email: account.email, password: 'a long testing passphrase' });
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  await screen.findByRole('heading', { name: 'Sign in to CodeSync' });
  expect(fetchMock.mock.calls[2][0]).toBe('/api/auth/logout');
});

test('displays rejected login and allows another attempt without mounting the editor', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(response({ user: null }))
    .mockResolvedValueOnce(response({ error: 'Email or password is incorrect.' }, 401));
  render(<App />);
  await screen.findByRole('heading', { name: 'Sign in to CodeSync' });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: account.email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'an incorrect passphrase' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Sign in' }).closest('form')!);
  expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect.');
  expect(screen.queryByText(`Workspace for ${account.email}`)).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled());
});

test('restores an existing session without asking for credentials', async () => {
  global.fetch = jest.fn().mockResolvedValue(response({ user: account }));
  render(<App />);
  expect(await screen.findByText(`Workspace for ${account.email}`)).toBeVisible();
  expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
});
