# M4OS native phone push: setup, test and handover

Status: code complete in the repository. Automated tests pass. NOT verified on a real phone. Nothing here is switched on in production, no migration applied, no ceiling raised, nothing deployed.

## 1. How it works
The M4OS Notification Center writes the notification (single source of truth: record, read state, history, preferences). Then `NotificationsService.pushToDevices()` also sends it to Web Push (browsers, existing, unchanged) and to `MobilePushService` (new). `MobilePushService` calls Google FCM HTTP v1 directly (Android). The APNs sender exists but is inactive until configured. No Expo push service, no other queue (a failed send is retried 3 times in-process with backoff; the notification itself is already stored).

Lock screen default: title `M4OS`, body `You have a new notification.` Nothing else. The payload's data block carries only opaque ids (notification, record type, record, project). A person can choose "Title only" or "Full text" in Profile; that is an explicit per-user choice.

Tapping a notification: the app signs the person in first if needed, opens the Alerts tab, marks it read, then opens the record:
- Issues: native Issue Details screen, loaded through the existing issues API for the signed-in person. 404 shows "no longer exists", 401/403 shows "you don't have access", offline and other errors have their own messages. Opening it as the assignee follows the existing server rule (first open moves the issue to Under Review); the app does not add workflow.
- Everything else (RFIs, drawings, tasks, submittals, QA/QC, snagging, approvals, meetings): the exact M4OS web page in an in-app viewer (WebView). Only M4OS pages load there; other links go to the phone browser. The viewer keeps its own cookies, so the first open may ask for the normal M4OS web sign-in once.
- A payload is never proof of access: the server decides when the record loads.
- Never falls back to the homepage; with nothing to open, the Alerts list is shown.

## 2. Cost (checked 17 Dec 2026)
1. FCM: Firebase's pricing page lists Cloud Messaging as no-cost on the Spark plan, no payment method needed. Use the Spark plan only; do not upgrade the project to Blaze.
2. Libraries: `expo-notifications`, `expo-device`, `react-native-webview` are free open source (MIT). Backend adds no dependency.
3. Android build: EAS Free plan (15 Android builds a month, low priority) or a local build. APK sideload costs nothing.
4. Google Play listing: USD 25 one time, optional, not needed for APK distribution.
5. Apple Developer Program: USD 99 a year. Needed for native iOS push and App Store/TestFlight. NOT used; deferred.
6. Render: no new service, worker or plan. Extra load is a few outbound HTTPS calls per notification.

## 3. Firebase configuration (owner steps, not done)
1. console.firebase.google.com: create a project on the Spark (no-cost) plan.
2. Add an Android app with package `com.engineeringos.capture`. Download `google-services.json`.
3. Project settings > Service accounts > Generate new private key (JSON). Keep it secret.
4. Render env var `FCM_SERVICE_ACCOUNT_JSON` on the API service = that JSON (raw or base64). Never in the app, never committed.
5. EAS: create a file env variable `GOOGLE_SERVICES_JSON` with `google-services.json`; `app.config.js` reads it. Locally, set `GOOGLE_SERVICES_JSON=./google-services.json` (file is git-ignored).
6. Optional `EXPO_PUBLIC_WEB_BASE_URL` (default `https://m4os.com`).

## 4. Android physical-device test (the only test that proves delivery)
1. Build and install the Android app with `GOOGLE_SERVICES_JSON` supplied, on staging or production API per approval.
2. Sign in. Accept the notification permission. Profile > Phone notifications shows "Notify this phone" on and your phone listed "(this phone)".
3. From another account or the web, assign an issue to the test user. With the phone locked and the app closed, confirm a notification arrives reading "M4OS / You have a new notification."
4. Tap it. Expect the Alerts tab then the native Issue screen for that issue. Repeat with an RFI: expect the in-app web page.
5. Repeat while the app is open (no banner, list refreshes) and while backgrounded.
6. Sign out; assign another issue; confirm no notification. Sign in as a second user on the same phone; confirm only that user's notifications arrive.
7. Remove the phone in Profile; confirm pushes stop at once and the phone cannot re-register.
8. Turn on airplane mode, create a notification, turn it off: confirm it arrives (FCM keeps it up to 24 hours).
Record the result. Until this passes on a real device, FCM delivery is unverified.

## 5. iPhone Web Push verification (existing capability, not verified here)
Apple supports Web Push only for web apps added to the Home Screen on iOS/iPadOS 16.4 or later (WebKit announcement), and the permission request must follow a tap.
1. iPhone on iOS 16.4+. Open m4os.com in Safari > Share > Add to Home Screen. Open it from the Home Screen icon.
2. Sign in, turn on phone/browser notifications from the web app's switch (the existing Web Push control).
3. Lock the phone; create a notification for that user; confirm it arrives and tapping opens the exact page.
Findings must be recorded per iPhone model and iOS version. Note: Web Push shows the web payload's title/body (existing behaviour), which is not the generic lock-screen text used for the Android app. A privacy-equivalent setting for Web Push is a separate follow-up.

## 6. Future iOS (APNs) path
`ApnsSender` is implemented and inactive. To enable later: pay for the Apple Developer Program, create an APNs key (.p8), set `APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`, `APNS_PRODUCTION` on Render, add the push entitlement in the iOS build, ship an iOS build. No redesign. Not tested against Apple.

## 7. Known limitations
1. If a phone's session expires silently, it still receives that person's (generic) pushes until they sign out/in or remove the phone. The server cannot be told.
2. Android battery savers on some brands delay pushes.
3. The in-app web viewer may need one web sign-in. A seamless handoff would need a new server-side one-time sign-in code, deliberately not built.
4. No native screens besides Issues. Issue screen is read-only.
5. Web Push (iPhone) does not use the generic-text privacy default.

## 8. Production steps (NOT executed; need owner approval each)
1. Review and merge the PR.
2. In a reviewed change, raise `APPROVED_MIGRATION_CEILING` to 127 and move `src/database/pending-migrations/127_mobile_push_devices.sql` into `migrations/`.
3. Deploy; the pre-deploy runner applies 127 (additive, idempotent, new table only).
4. Set `FCM_SERVICE_ACCOUNT_JSON` on Render; redeploy.
5. Build the Android app; run section 4; pilot with a few staff; then roll out.
