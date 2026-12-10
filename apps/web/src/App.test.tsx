import { fireEvent, render, screen } from '@testing-library/react';
import { Workspace } from './Workspace';
function App() { return <Workspace user={{ id: 'test', email: 'student@example.test' }} onLogout={async () => {}} />; }
import { initialCode } from './editor/sample';

jest.mock('./backend/useBackendStatus', () => ({ useBackendStatus: () => 'connected' }));

// Test workspace behavior here; Playwright exercises the real Monaco editor.
jest.mock('./editor/CodeEditor', () => {
  const { forwardRef, useEffect, useImperativeHandle, useState } = jest.requireActual<typeof import('react')>('react');
  const { initialCode: sample } = jest.requireActual('./editor/sample');
  return {
    CodeEditor: forwardRef<{ resetSample: () => void }, {
      onChange: (value: string) => void;
      onSaveChange: (status: 'saved' | 'saving') => void;
      onSharingChange: (state: { status: 'connected'; ready: boolean }) => void;
    }>(function MockCodeEditor({ onChange, onSharingChange, onSaveChange }, ref) {
      const [value, setValue] = useState(sample);
      useEffect(() => { onSharingChange({ status: 'connected', ready: true }); onSaveChange('saved'); }, [onSharingChange, onSaveChange]);
      useImperativeHandle(ref, () => ({ resetSample: () => { setValue(sample); onChange(sample); } }));
      return <><textarea aria-label="Test editor" value={value} onChange={(event) => {
        setValue(event.target.value);
        onChange(event.target.value); onSaveChange('saving');
      }} /><button onClick={() => onSaveChange('saved')}>Simulate database confirmation</button></>;
    }),
  };
});

afterEach(() => jest.restoreAllMocks());

test('reports unsaved edits and restores the sample only after confirmation', () => {
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  render(<App />);
  const editor = screen.getByRole('textbox', { name: 'Test editor' });
  const reset = screen.getByRole('button', { name: 'Reset sample' });
  expect(reset).toBeDisabled();

  fireEvent.change(editor, { target: { value: 'const answer = 42;' } });
  expect(screen.getByRole('status')).toHaveTextContent('Saving to database...');
  fireEvent.click(reset);
  expect(editor).toHaveValue('const answer = 42;');

  confirm.mockReturnValue(true);
  fireEvent.click(reset);
  expect(screen.getByRole('textbox', { name: 'Test editor' })).toHaveValue(initialCode);
  expect(reset).toBeDisabled();
});

test('warns before leaving until the database confirms the changed text', () => {
  render(<App />);
  const unchanged = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unchanged);
  expect(unchanged.defaultPrevented).toBe(false);

  fireEvent.change(screen.getByRole('textbox', { name: 'Test editor' }), { target: { value: '// changed' } });
  const changed = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(changed);
  expect(changed.defaultPrevented).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Simulate database confirmation' }));
  expect(screen.getByRole('status')).toHaveTextContent('Saved to database');
  const saved = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(saved);
  expect(saved.defaultPrevented).toBe(false);
});
