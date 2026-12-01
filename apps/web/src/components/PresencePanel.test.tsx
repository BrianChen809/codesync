import { fireEvent, render, screen } from '@testing-library/react';
import { PresencePanel } from './PresencePanel';

test('applies a trimmed name and selected color only on submit', () => {
  const onProfileChange = jest.fn();
  render(<PresencePanel profile={{ name: 'Guest', color: '#71e8cc' }} participants={[]} connected onProfileChange={onProfileChange} />);
  fireEvent.change(screen.getByLabelText('Display name'), { target: { value: '  Alice  ' } });
  fireEvent.change(screen.getByLabelText('Cursor color'), { target: { value: '#7db7ff' } });
  expect(onProfileChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Update profile' }));
  expect(onProfileChange).toHaveBeenCalledWith({ name: 'Alice', color: '#7db7ff' });
});

test('renders names as text and distinguishes this session from other users', () => {
  render(<PresencePanel profile={{ name: 'Alice', color: '#71e8cc' }} participants={[
    { id: 1, name: 'Alice', color: '#71e8cc', isSelf: true },
    { id: 2, name: '<b>Bob</b>', color: '#7db7ff', isSelf: false },
  ]} connected onProfileChange={jest.fn()} />);
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(screen.getByText('<b>Bob</b>')).toBeVisible();
  expect(screen.getByText('(you)')).toBeVisible();
  expect(screen.queryByRole('strong')).not.toBeInTheDocument();
});
