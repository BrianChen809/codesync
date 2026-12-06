export const fileName: string;
export const initialCode: string;
export const documentName: string;
export const messageSaveCheckpoint: 4;
export const messageSaved: 5;
export interface UserProfile { name: string; color: string }
export const presenceColors: readonly string[];
export function readUserProfile(value: unknown): UserProfile | null;
