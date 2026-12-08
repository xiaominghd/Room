import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { api } from './api';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

/** 本地通知：用于验证权限/通知展示；远程推送仍走 Expo Push */
export async function showLocalNotification(title: string, body: string): Promise<boolean> {
  try {
    const current = await Notifications.getPermissionsAsync();
    const granted = current.granted || (await Notifications.requestPermissionsAsync()).granted;
    if (!granted) return false;
    await Notifications.scheduleNotificationAsync({
      content: { title, body },
      trigger: null,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * 注册 Expo Push token。
 * 没有 EAS projectId 时静默跳过（Expo Go/本地预览通常没有远程推送）。
 */
export async function registerPushToken(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    const current = await Notifications.getPermissionsAsync();
    let granted = current.granted;
    if (!granted) {
      const asked = await Notifications.requestPermissionsAsync();
      granted = asked.granted;
    }
    if (!granted) return false;

    const projectId =
      (Constants.expoConfig as any)?.extra?.eas?.projectId
      || (Constants as any)?.easConfig?.projectId
      || process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
    if (!projectId) return false;

    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    if (!token) return false;
    await api.registerPushToken(token, Platform.OS);
    return true;
  } catch {
    return false;
  }
}
