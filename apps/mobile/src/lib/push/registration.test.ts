import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type * as Registration from './registration';

// The real src/lib/push/registration.ts is loaded with the real ./lifecycle rules; the native modules
// (react-native, expo-notifications, expo-device, expo-secure-store, expo-constants) and the
// notifications API are replaced with in-memory fakes so each branch of the push flow can be driven.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('node:module');

const secure = new Map<string, string>();
const platform = { OS: 'android' as 'android' | 'ios' };
const device = { isDevice: true, manufacturer: 'Samsung' as string | null, modelName: 'Galaxy S24' as string | null };
let perm = { granted: true, canAskAgain: true };
let requestResult = { granted: true, canAskAgain: true };
let token: { data: unknown } = { data: 'fcm-token-1' };
let config = { android: true, ios: false };
let registerError: unknown = null;
let unregisterError: unknown = null;
const channels: Array<{ id: string; opts: { importance: number; name: string } }> = [];
const registered: unknown[] = [];
const unregistered: string[] = [];
let permissionRequests = 0;
let handler: { handleNotification: () => Promise<unknown> } | null = null;

const stubs: Record<string, unknown> = {
  'react-native': { Platform: platform },
  'expo-device': device,
  'expo-constants': { __esModule: true, default: { expoConfig: { version: '2.3.0' } } },
  'expo-secure-store': {
    getItemAsync: async (k: string) => secure.get(k) ?? null,
    setItemAsync: async (k: string, v: string) => { secure.set(k, v); },
    deleteItemAsync: async (k: string) => { secure.delete(k); },
  },
  'expo-notifications': {
    AndroidImportance: { DEFAULT: 3, HIGH: 4, MAX: 5 },
    setNotificationChannelAsync: async (id: string, opts: { importance: number; name: string }) => { channels.push({ id, opts }); },
    setNotificationHandler: (h: typeof handler) => { handler = h; },
    getPermissionsAsync: async () => perm,
    requestPermissionsAsync: async () => { permissionRequests++; return requestResult; },
    getDevicePushTokenAsync: async () => token,
  },
  '../notifications.api': {
    getMobilePushConfig: async () => config,
    registerMobileDevice: async (body: unknown) => { if (registerError) throw registerError; registered.push(body); },
    unregisterMobileDevice: async (id: string) => { if (unregisterError) throw unregisterError; unregistered.push(id); },
  },
};
const originalLoad = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request in stubs ? stubs[request] : originalLoad.call(this, request, ...rest);
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const reg = require('./registration') as typeof Registration;

const refused = (code: string) => ({ response: { status: 403, data: { error: { code } } } });

beforeEach(() => {
  secure.clear(); channels.length = 0; registered.length = 0; unregistered.length = 0;
  platform.OS = 'android';
  device.isDevice = true; device.manufacturer = 'Samsung'; device.modelName = 'Galaxy S24';
  perm = { granted: true, canAskAgain: true };
  requestResult = { granted: true, canAskAgain: true };
  token = { data: 'fcm-token-1' };
  config = { android: true, ios: false };
  registerError = null; unregisterError = null; permissionRequests = 0;
});

test('getInstallationId creates a 32-hex id once and then reuses it', async () => {
  const id = await reg.getInstallationId();
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.equal(await reg.getInstallationId(), id);
  assert.equal(secure.get('eos_push_installation_id'), id);
});

test('opt-out is stored per account', async () => {
  await reg.setPushOptOut('u1', true);
  assert.equal(await reg.isPushOptedOut('u1'), true);
  assert.equal(await reg.isPushOptedOut('u2'), false);
  await reg.setPushOptOut('u1', false);
  assert.equal(await reg.isPushOptedOut('u1'), false);
  assert.equal(secure.has('eos_push_opt_out_u1'), false);
});

test('getStoredPushState ignores unknown stored values', async () => {
  secure.set('eos_push_state_u1', 'blocked');
  secure.set('eos_push_state_u2', 'weird');
  assert.equal(await reg.getStoredPushState('u1'), 'blocked');
  assert.equal(await reg.getStoredPushState('u2'), null);
});

test('mayRegisterAutomatically is false when opted out or removed', async () => {
  assert.equal(await reg.mayRegisterAutomatically('u1'), true);
  await reg.setPushOptOut('u1', true);
  assert.equal(await reg.mayRegisterAutomatically('u1'), false);
  secure.set('eos_push_state_u2', 'removed');
  assert.equal(await reg.mayRegisterAutomatically('u2'), false);
});

test('setupNotificationChannels creates three priority channels on Android only', async () => {
  await reg.setupNotificationChannels();
  assert.deepEqual(channels.map((c) => [c.id, c.opts.importance]), [['m4os-normal', 3], ['m4os-high', 4], ['m4os-critical', 5]]);
  channels.length = 0;
  platform.OS = 'ios';
  await reg.setupNotificationChannels();
  assert.equal(channels.length, 0);
});

test('the foreground handler shows no banner, sound or badge', async () => {
  reg.installForegroundHandler();
  assert.deepEqual(await handler!.handleNotification(), { shouldShowAlert: false, shouldPlaySound: false, shouldSetBadge: false });
});

test('currentPushStatus covers each state', async () => {
  device.isDevice = false;
  assert.equal(await reg.currentPushStatus('u1'), 'unsupported');
  device.isDevice = true;
  assert.equal(await reg.currentPushStatus('u1'), 'on');
  perm = { granted: false, canAskAgain: true };
  assert.equal(await reg.currentPushStatus('u1'), 'off');
  perm = { granted: false, canAskAgain: false };
  assert.equal(await reg.currentPushStatus('u1'), 'denied');
  await reg.setPushOptOut('u1', true);
  assert.equal(await reg.currentPushStatus('u1'), 'off');
  secure.set('eos_push_state_u1', 'blocked');
  assert.equal(await reg.currentPushStatus('u1'), 'blocked');
});

test('enablePush registers this install and clears opt-out and stored state', async () => {
  await reg.setPushOptOut('u1', true);
  secure.set('eos_push_state_u1', 'removed');
  const status = await reg.enablePush({ userId: 'u1', askPermission: true, explicit: true });
  assert.equal(status, 'on');
  const installationId = secure.get('eos_push_installation_id');
  assert.deepEqual(registered, [{
    installationId, platform: 'android', token: 'fcm-token-1', deviceName: 'Samsung Galaxy S24', appVersion: '2.3.0', explicit: true,
  }]);
  assert.equal(await reg.isPushOptedOut('u1'), false);
  assert.equal(await reg.getStoredPushState('u1'), null);
  assert.equal(channels.length, 3);
});

test('enablePush sends explicit false and no device name when unknown', async () => {
  device.manufacturer = null; device.modelName = null;
  await reg.enablePush({ userId: 'u1', askPermission: false });
  assert.equal((registered[0] as { explicit: boolean }).explicit, false);
  assert.equal((registered[0] as { deviceName?: string }).deviceName, undefined);
});

test('enablePush returns unsupported on a simulator and unavailable when the platform is not configured', async () => {
  device.isDevice = false;
  assert.equal(await reg.enablePush({ userId: 'u1', askPermission: true }), 'unsupported');
  device.isDevice = true;
  platform.OS = 'ios';
  assert.equal(await reg.enablePush({ userId: 'u1', askPermission: true }), 'unavailable');
  assert.equal(registered.length, 0);
});

test('enablePush asks for permission only when allowed to', async () => {
  perm = { granted: false, canAskAgain: true };
  assert.equal(await reg.enablePush({ userId: 'u1', askPermission: false }), 'off');
  assert.equal(permissionRequests, 0);

  requestResult = { granted: false, canAskAgain: false };
  assert.equal(await reg.enablePush({ userId: 'u1', askPermission: true }), 'denied');
  assert.equal(permissionRequests, 1);

  requestResult = { granted: true, canAskAgain: true };
  assert.equal(await reg.enablePush({ userId: 'u1', askPermission: true }), 'on');
  assert.equal(permissionRequests, 2);
});

test('enablePush returns unavailable for an empty or non-string token', async () => {
  token = { data: '' };
  assert.equal(await reg.enablePush({ userId: 'u1', askPermission: true }), 'unavailable');
  token = { data: { apns: 1 } };
  assert.equal(await reg.enablePush({ userId: 'u1', askPermission: true }), 'unavailable');
  assert.equal(registered.length, 0);
});

test('enablePush remembers a server refusal and maps other failures to unavailable', async () => {
  registerError = refused('DEVICE_REMOVED');
  assert.equal(await reg.enablePush({ userId: 'u1', askPermission: true }), 'removed');
  assert.equal(await reg.getStoredPushState('u1'), 'removed');

  registerError = refused('DEVICE_REVOKED_BY_ADMIN');
  assert.equal(await reg.enablePush({ userId: 'u2', askPermission: true }), 'blocked');
  assert.equal(await reg.getStoredPushState('u2'), 'blocked');

  registerError = new Error('Network Error');
  assert.equal(await reg.enablePush({ userId: 'u3', askPermission: true }), 'unavailable');
  assert.equal(await reg.getStoredPushState('u3'), null);
});

test('disablePush unregisters this install and swallows failures', async () => {
  const id = await reg.getInstallationId();
  await reg.disablePush();
  assert.deepEqual(unregistered, [id]);
  unregisterError = new Error('offline');
  await assert.doesNotReject(() => reg.disablePush());
});
