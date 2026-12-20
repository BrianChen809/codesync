import { useState, type CSSProperties, type FormEvent } from 'react';
import { presenceColors, readUserProfile, type UserProfile } from '@codesync/protocol';
import type { Participant } from '../editor/presence';

interface Props {
  profile: UserProfile;
  participants: Participant[];
  connected: boolean;
  onProfileChange: (profile: UserProfile) => void;
}

export function PresencePanel({ profile, participants, connected, onProfileChange }: Props) {
  const [name, setName] = useState(profile.name);
  const [color, setColor] = useState(profile.color);
  const [error, setError] = useState('');
  function update(event: FormEvent) {
    event.preventDefault();
    const value = readUserProfile({ name, color });
    if (!value) { setError('Use a name of 1–24 characters and a listed color.'); return; }
    setError('');
    setName(value.name);
    onProfileChange(value);
  }
  return (
    <section className="presence-panel" aria-labelledby="presence-heading">
      <div className="presence-heading">
        <h2 id="presence-heading">People in this session <span>({participants.length})</span></h2>
        <span className="muted">Display names are local to each tab</span>
      </div>
      <form className="profile-form" onSubmit={update}>
        <label>Display name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={24} required /></label>
        <label>Cursor color<select value={color} onChange={(event) => setColor(event.target.value)}>
          {presenceColors.map((value, index) => <option key={value} value={value}>{['Mint', 'Blue', 'Amber', 'Lilac', 'Coral', 'Lime'][index]}</option>)}
        </select></label>
        <button className="button-secondary" type="submit">Update profile</button>
      </form>
      {error && <p role="alert">{error}</p>}
      <ul className="participant-list" aria-label="Connected users">
        {participants.map((user) => <li key={user.id} data-client-id={user.id} style={{ '--user-color': user.color } as CSSProperties}>
          <span className="participant-color" aria-hidden="true" />
          <span>{user.name}</span>{user.isSelf && <span className="muted">(you)</span>}
        </li>)}
      </ul>
      {!connected && <p className="muted">Connect to the shared session to see who is online.</p>}
    </section>
  );
}
