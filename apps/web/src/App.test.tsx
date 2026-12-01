import { fireEvent, render, screen } from '@testing-library/react';
import { App } from './App';
import { initialCode } from './editor/sample';

jest.mock('./backend/useBackendStatus', () => ({ useBackendStatus: () => 'connected' }));

// Test workspace behavior here; Playwright exercises the real Monaco editor.
jest.mock('./editor/CodeEditor', () => {
  const { forwardRef, useEffect, useImperativeHandle, useState } = jest.requireActual<typeof import('react')>('react');
  const { initialCode: sample } = jest.requireActual('./editor/sample');
  return {
    CodeEditor: forwardRef<{ resetSample: () => void }, {
      onChange: (value: string) => void;
      onSharingChange: (state: { status: 'connected'; ready: boolean }) => void;
    }>(function MockCodeEditor({ onChange, onSharingChange }, ref) {
      const [value, setValue] = useState(sample);
      useEffect(() => { onSharingChange({ status: 'connected', ready: true }); }, [onSharingChange]);
      useImperativeHandle(ref, () => ({ resetSample: () => { setValue(sample); onChange(sample); } }));
      return <textarea aria-label="Test editor" value={value} onChange={(event) => {
        setValue(event.target.value);
        onChange(event.target.value);
      }} />;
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
  expect(screen.getByRole('status')).toHaveTextContent('Edited document · not saved permanently');
  fireEvent.click(reset);
  expect(editor).toHaveValue('const answer = 42;');

  confirm.mockReturnValue(true);
  fireEvent.click(reset);
  expect(screen.getByRole('textbox', { name: 'Test editor' })).toHaveValue(initialCode);
  expect(reset).toBeDisabled();
});

test('warns before leaving only while the sample has been changed', () => {
  render(<App />);
  const unchanged = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(unchanged);
  expect(unchanged.defaultPrevented).toBe(false);

  fireEvent.change(screen.getByRole('textbox', { name: 'Test editor' }), { target: { value: '// changed' } });
  const changed = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(changed);
  expect(changed.defaultPrevented).toBe(true);
});
