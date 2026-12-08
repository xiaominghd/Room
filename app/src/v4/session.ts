import * as SecureStore from 'expo-secure-store';

export type SavedUser = { id: string; name: string };
export type SavedSession = { token: string; user: SavedUser };

const TOKEN_KEY = 'room.auth.token';
const USER_KEY = 'room.auth.user';

/** 只存 token 和最小用户信息；不存密码 */
export async function saveSession(token: string, user: SavedUser): Promise<void> {
  if (!token || !user?.id) return;
  await Promise.all([
    SecureStore.setItemAsync(TOKEN_KEY, token),
    SecureStore.setItemAsync(USER_KEY, JSON.stringify({ id: user.id, name: user.name })),
  ]);
}

export async function loadSession(): Promise<SavedSession | null> {
  const [token, raw] = await Promise.all([
    SecureStore.getItemAsync(TOKEN_KEY),
    SecureStore.getItemAsync(USER_KEY),
  ]);
  if (!token || !raw) return null;
  try {
    const user = JSON.parse(raw) as SavedUser;
    if (!user?.id || !user?.name) return null;
    return { token, user };
  } catch {
    return null;
  }
}

export async function clearSession(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(TOKEN_KEY),
    SecureStore.deleteItemAsync(USER_KEY),
  ]);
}
