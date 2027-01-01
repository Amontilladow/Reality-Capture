# M4OS Android app

A Trusted Web Activity: a small Android wrapper that opens https://www.m4os.com/projects full screen, with the M4OS name
and icon. Generated with Bubblewrap (`@bubblewrap/core` 1.28, Apache-2.0) from `apps/web/public/manifest.webmanifest`;
`twa-manifest.json` records the settings it was generated from.

Staff install it from the **Install app** button on Android phones, which downloads `/downloads/m4os.apk` from
m4os.com (`apps/web/public/downloads/m4os.apk`). There is no Google Play listing.

| What | Value |
|---|---|
| Package | `com.m4contracting.m4os` |
| Opens | `https://www.m4os.com/projects` (whole `https://www.m4os.com/` scope; m4os.com forwards there, so the app opens www directly) |
| Android | 7.0 (API 24) and newer |
| Without Chrome | opens in the phone's browser as a custom tab |

## Photos shared into the app

Version 2 (1.0.1) did not accept shared files. Since version 3 (1.0.2), M4OS appears in Android's share list
for JPEG, PNG and WebP images, and opens `/share-capture`.

## Why it needs no update for M4OS changes

The app has no copy of M4OS inside it: every page comes from m4os.com, so every merge reaches the app the next time
it opens. Build a new APK only to change the app itself (name, icon, start page, Android version support).

## The browser bar

Android shows the app without a browser bar only when https://www.m4os.com/.well-known/assetlinks.json lists the SHA-256
fingerprint of the key that signed the APK (`apps/web/public/.well-known/assetlinks.json`). The `hosted-apk` check in
`.github/workflows/android-app.yml` fails if the hosted APK and that file disagree.

## Releasing a new version

1. Raise `versionCode` (by 1) and `versionName` in `app/build.gradle`, and `ANDROID_APP.version` in
   `apps/web/src/lib/pwa-install.ts`.
2. Build: `./gradlew assembleRelease` (or let the `build` job of the Android app workflow do it).
3. Sign `app/build/outputs/apk/release/app-release-unsigned.apk` with the **M4OS release key** (alias `m4os`):
   `zipalign -p 4` then `apksigner sign --ks <keystore> --ks-key-alias m4os`.
4. Replace `apps/web/public/downloads/m4os.apk` and open a PR. Phones that have the app take the new file as an
   update when installed over it.

The same key must sign every version: Android refuses an update signed by another key. The keystore and its password are
held by M4 Contracting and are never committed (see `.gitignore`).

### The key was replaced at 1.0.2

The key that signed 1.0.0 and 1.0.1 could not be found, so 1.0.2 has a new one. A phone with 1.0.0 or 1.0.1 must
uninstall M4OS before installing 1.0.2 or later. `assetlinks.json` lists the new fingerprint first and keeps the old one,
so that copies not yet replaced still open without a browser bar. Remove the old one once none are left.
