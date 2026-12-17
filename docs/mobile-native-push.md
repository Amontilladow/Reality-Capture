# M4OS native phone push: setup and handover

Status: code complete in the repository, NOT verified on a real phone. Nothing here is switched on in production.

## How it works
M4OS Notification Center writes the notification, then `NotificationsService.pushToDevices()` sends it to Web Push (browsers, existing) and to `MobilePushService` (phones, new). The phone service sends directly to Google FCM (Android) or Apple APNs (iOS). No Expo push service, no other intermediary. The notification row stays the source of truth: read state and history are the existing ones.

Tapping a notification opens the app's Alerts tab, marks it read and opens the record on the M4OS website (exact page, same map as the web bell). The app has no native record screens yet.

## Cost
1. Android: Firebase project (free for FCM), APK from EAS Free (15 Android builds a month) or a local build. No recurring cost.
2. iOS: requires Apple Developer Program (USD 99 a year) for APNs and for installing the app. Not AED 0. Until approved, iPhone staff use Web Push through the installed web app.

## Credentials (never commit)
Backend (Render env vars, set by the owner, not by code):
- `FCM_SERVICE_ACCOUNT_JSON`: Firebase service-account JSON (raw or base64). Firebase console > Project settings > Service accounts.
- iOS only: `APNS_KEY_P8` (key text, `\n` allowed), `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID` (`com.engineeringos.capture`), `APNS_PRODUCTION` (`false` for sandbox).
Mobile build:
- `GOOGLE_SERVICES_JSON`: EAS file environment variable holding `google-services.json` (app id `com.engineeringos.capture`). Read by `app.config.js`. For iOS add `GoogleService-Info.plist` only if Firebase is used on iOS; direct APNs needs none.
- `EXPO_PUBLIC_WEB_BASE_URL` (default `https://m4os.com`).

## Release steps (owner approval needed at each)
1. Review and merge the PR. Raise `APPROVED_MIGRATION_CEILING` to 127 and move `src/database/pending-migrations/127_mobile_push_devices.sql` into `migrations/` in a reviewed change (the repository guard test enforces this).
2. Create the Firebase project; add the Android app; set `FCM_SERVICE_ACCOUNT_JSON` on Render.
3. Build the Android app with `GOOGLE_SERVICES_JSON` supplied; install on a test phone.
4. Pilot with a few M4 employees: sign in, allow notifications, create a notification for that user, confirm delivery with the phone locked and the app closed, tap it, confirm the record opens.
5. Only then roll out. iOS follows the Apple steps above.

## Known limits
- If a phone's session expires, it keeps receiving that person's pushes (title only by default) until they sign in and out or an admin removes the phone from Profile. The server cannot be told when a session silently expires.
- Android battery savers on some brands can delay pushes.
- Opening a record uses the phone browser; the person may need to sign in to the website there.
