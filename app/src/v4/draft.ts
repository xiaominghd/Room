import * as SecureStore from 'expo-secure-store';

const key = (userId: string) => `room.draft.${userId}`;

export async function loadDraft(userId: string): Promise<string> {
  if (!userId) return '';
  try {
    return (await SecureStore.getItemAsync(key(userId))) || '';
  } catch {
    return '';
  }
}

export async function saveDraft(userId: string, text: string): Promise<void> {
  if (!userId) return;
  try {
    if (text) await SecureStore.setItemAsync(key(userId), text);
    else await SecureStore.deleteItemAsync(key(userId));
  } catch {}
}

export async function clearDraft(userId: string): Promise<void> {
  if (!userId) return;
  try {
    await SecureStore.deleteItemAsync(key(userId));
  } catch {}
}
