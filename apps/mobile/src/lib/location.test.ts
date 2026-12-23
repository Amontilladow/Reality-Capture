import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// getCurrentGpsTag against a fake expo-location: it must never throw, and must fall back to nulls when
// permission is refused or the position read fails.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('node:module');

let perm = 'granted';
let requested = 'granted';
let requestCalls = 0;
let positionError: Error | null = null;
let heading: { trueHeading: number; magHeading?: number } | Error = { trueHeading: 45, magHeading: 40 };

const stubs: Record<string, unknown> = {
  'expo-location': {
    Accuracy: { High: 4 },
    getForegroundPermissionsAsync: async () => ({ status: perm }),
    requestForegroundPermissionsAsync: async () => { requestCalls += 1; return { status: requested }; },
    getCurrentPositionAsync: async (opts: { accuracy: number }) => {
      assert.equal(opts.accuracy, 4);
      if (positionError) throw positionError;
      return { coords: { latitude: 24.46, longitude: 54.37, accuracy: 5 } };
    },
    getHeadingAsync: async () => { if (heading instanceof Error) throw heading; return heading; },
  },
};
const originalLoad = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request in stubs ? stubs[request] : originalLoad.call(this, request, ...rest);
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getCurrentGpsTag } = require('./location');
const EMPTY = { gpsLat: null, gpsLng: null, gpsAccuracyM: null, compassHeadingDeg: null };

beforeEach(() => {
  perm = 'granted'; requested = 'granted'; requestCalls = 0; positionError = null; heading = { trueHeading: 45, magHeading: 40 };
});

test('returns position and true heading when permission is granted', async () => {
  assert.deepEqual(await getCurrentGpsTag(), { gpsLat: 24.46, gpsLng: 54.37, gpsAccuracyM: 5, compassHeadingDeg: 45 });
  assert.equal(requestCalls, 0);
});

test('asks for permission when not yet granted and gives nulls when refused', async () => {
  perm = 'undetermined';
  requested = 'denied';
  assert.deepEqual(await getCurrentGpsTag(), EMPTY);
  assert.equal(requestCalls, 1);
});

test('uses magnetic heading when true heading is unavailable, and null when the sensor fails', async () => {
  heading = { trueHeading: -1, magHeading: 120 };
  assert.equal((await getCurrentGpsTag()).compassHeadingDeg, 120);
  heading = new Error('no sensor');
  const tag = await getCurrentGpsTag();
  assert.equal(tag.compassHeadingDeg, null);
  assert.equal(tag.gpsLat, 24.46);
});

test('never throws when the position read fails', async () => {
  positionError = new Error('timeout');
  assert.deepEqual(await getCurrentGpsTag(), EMPTY);
});
