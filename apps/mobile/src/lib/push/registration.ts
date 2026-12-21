import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import {
  getMobilePushConfig, registerMobileDevice, unregisterMobileDevice,
} from '../notifications.api';
import { classifyRegisterError, mayAutoRegister, optOutKey, parseStoredState, pushStateKey, type StoredPushState } from './lifecycle';

// Native phone push registration. The token is the raw FCM (Android) or APNs (iOS) device token from
// getDevicePushTokenAsync: no Expo push service or other intermediary is involved, and no provider
// credential ever lives in the app. The server holds those.

const INSTALL_KEY = 'eos_push_installation_id';

export type PushStatus = 'unsupported' | 'denied' | 'unavailable' | 'on' | 'off' | 'removed' | 'blocked';

function randomId(): string {
  const bytes = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
}

// One random id per install: a refreshed token replaces this install's row instead of adding a new one.
export async function getInstallationId(): Promise<string> {
  const existing = await SecureStore.getItemAsync(INSTALL_KEY);
  if (existing) return existing;
  const id = randomId();
  await SecureStore.setItemAsync(INSTALL_KEY, id);
  return id;
}

// Opt-out and removal state are per account: they follow the person, not the phone.
export const isPushOptedOut = async (userId: string) => (await SecureStore.getItemAsync(optOutKey(userId))) === '1';
export const setPushOptOut = (userId: string, v: boolean) =>
  (v ? SecureStore.setItemAsync(optOutKey(userId), '1') : SecureStore.deleteItemAsync(optOutKey(userId)));
export const getStoredPushState = async (userId: string): Promise<StoredPushState | null> => parseStoredState(await SecureStore.getItemAsync(pushStateKey(userId)));
const setStoredPushState = (userId: string, v: StoredPushState | null) =>
  (v ? SecureStore.setItemAsync(pushStateKey(userId), v) : SecureStore.deleteItemAsync(pushStateKey(userId)));

// App start and token refresh call this: false when the person switched push off, or the phone was removed/blocked.
export async function mayRegisterAutomatically(userId: string): Promise<boolean> {
  return mayAutoRegister(await isPushOptedOut(userId), await getStoredPushState(userId));
}

// Channels carry the priority: critical items stay prominent, normal ones stay quiet.
export async function setupNotificationChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('m4os-normal', { name: 'M4OS notifications', importance: Notifications.AndroidImportance.DEFAULT, lightColor: '#4FB6E8' });
  await Notifications.setNotificationChannelAsync('m4os-high', { name: 'M4OS important', importance: Notifications.AndroidImportance.HIGH, lightColor: '#FF7A29' });
  await Notifications.setNotificationChannelAsync('m4os-critical', {
    name: 'M4OS critical', importance: Notifications.AndroidImportance.MAX, vibrationPattern: [0, 400, 250, 400], lightColor: '#F87171', bypassDnd: false,
  });
}

// While the app is open the in-app list is the surface: no banner stacked on top of the screen the person is using.
export function installForegroundHandler(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowAlert: false, shouldPlaySound: false, shouldSetBadge: false }),
  });
}

export async function currentPushStatus(userId: string): Promise<PushStatus> {
  if (!Device.isDevice) return 'unsupported';
  const state = await getStoredPushState(userId);
  if (state) return state;
  if (await isPushOptedOut(userId)) return 'off';
  const perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) return perm.canAskAgain ? 'off' : 'denied';
  return 'on';
}

// Asks for permission when allowed, then registers this install. Never throws: a phone without
// Play Services, a denied permission or an offline start must not break sign-in.
// `explicit` is true only when the person switched notifications on themselves; it is the one thing that may
// re-enrol a phone they had removed. An administrator's block is never overridden from the app.
export async function enablePush(opts: { userId: string; askPermission: boolean; explicit?: boolean }): Promise<PushStatus> {
  try {
    if (!Device.isDevice) return 'unsupported';
    const config = await getMobilePushConfig();
    const platform = Platform.OS === 'ios' ? 'ios' : 'android';
    if (!config[platform]) return 'unavailable';

    await setupNotificationChannels();
    let perm = await Notifications.getPermissionsAsync();
    if (!perm.granted && opts.askPermission && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return perm.canAskAgain ? 'off' : 'denied';

    const token = await Notifications.getDevicePushTokenAsync();
    if (typeof token.data !== 'string' || !token.data) return 'unavailable';
    await registerMobileDevice({
      installationId: await getInstallationId(),
      platform,
      token: token.data,
      deviceName: [Device.manufacturer, Device.modelName].filter(Boolean).join(' ') || undefined,
      appVersion: Constants.expoConfig?.version,
      explicit: opts.explicit === true,
    });
    await setPushOptOut(opts.userId, false);
    await setStoredPushState(opts.userId, null);
    return 'on';
  } catch (err) {
    const failure = classifyRegisterError(err);
    if (failure === 'other') return 'unavailable';
    // Refused by the server: remember it so app start and token refresh stop retrying, and say so in Profile.
    await setStoredPushState(opts.userId, failure).catch(() => {});
    return failure;
  }
}

// Sign-out, account switch or "switch off": this phone stops receiving this person's notifications. Best effort,
// because the call needs a live session; the server also moves the token to whoever registers it next, so a
// failed call here never leaves the previous account receiving on a phone the next person signs into.
export async function disablePush(): Promise<void> {
  try { await unregisterMobileDevice(await getInstallationId()); } catch { /* offline or session already gone */ }
}
