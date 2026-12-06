// Shared by the browser and server so the starter document has one definition.
export const fileName = 'main.ts';
export const documentName = 'main';
// Extensions to the standard Yjs WebSocket protocol.
export const messageSaveCheckpoint = 4;
export const messageSaved = 5;
export const presenceColors = ['#71e8cc', '#7db7ff', '#f7bc73', '#e7a0ee', '#ff9292', '#c4dc79'];

export function readUserProfile(value) {
  if (!value || typeof value !== 'object') return null;
  const { name, color } = value;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 24 || /[\x00-\x1f\x7f]/.test(name)) return null;
  if (!presenceColors.includes(color)) return null;
  return { name: name.trim(), color };
}
export const initialCode = `// Welcome to your CodeSync workspace.
// Try changing the message or adding a new function.

type Developer = {
  name: string;
  building: string;
};

function welcome(developer: Developer): string {
  return \`Hello, \${developer.name}! Let's build \${developer.building}.\`;
}

const developer: Developer = {
  name: 'world',
  building: 'something together',
};

console.log(welcome(developer));
`;
