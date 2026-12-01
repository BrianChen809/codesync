import { presenceColors, readUserProfile, type UserProfile } from '@codesync/protocol';
import type { Awareness } from 'y-protocols/awareness';

export interface Participant extends UserProfile { id: number; isSelf: boolean }
const profileKey = 'codesync.session-profile';

export function createSessionProfile(): UserProfile {
  try {
    const stored = readUserProfile(JSON.parse(sessionStorage.getItem(profileKey) ?? 'null'));
    if (stored) return stored;
  } catch { /* Storage may be unavailable; an in-memory profile still works. */ }
  const random = crypto.getRandomValues(new Uint32Array(1))[0];
  return { name: `Guest ${random.toString(16).slice(0, 4)}`, color: presenceColors[random % presenceColors.length] };
}

export function rememberProfile(profile: UserProfile) {
  try { sessionStorage.setItem(profileKey, JSON.stringify(profile)); } catch { /* Keep it in memory. */ }
}

export function getParticipants(awareness: Awareness): Participant[] {
  const participants: Participant[] = [];
  for (const [id, state] of awareness.getStates()) {
    const profile = readUserProfile(state.user);
    if (profile) participants.push({ id, ...profile, isSelf: id === awareness.clientID });
  }
  return participants.sort((a, b) => Number(b.isSelf) - Number(a.isSelf) || a.id - b.id);
}

export function cursorStyles(participants: Participant[]): string {
  return participants.filter((user) => !user.isSelf).map(({ id, name, color }) => `
    .yRemoteSelection-${id} { background-color: ${color}40; }
    .yRemoteSelectionHead-${id} { position: absolute; border-left: 2px solid ${color}; height: 100%; }
    .yRemoteSelectionHead-${id}::after {
      content: ${JSON.stringify(name)}; background: ${color}; color: #11151c;
      position: absolute; top: -18px; left: -2px; padding: 1px 5px;
      border-radius: 3px 3px 3px 0; font: 12px/16px sans-serif; white-space: nowrap;
    }
  `).join('\n');
}
