# M4OS native phone push: setup, test and handover

Status: code complete in the repository after the PR #325 review corrections. Automated tests pass. NOT verified on a real Android phone or iPhone (see sections 4 and 5). Nothing here is switched on in production, no migration applied, no ceiling raised, nothing deployed.

## 1. How it works
The M4OS Notification Center writes the notification first (single source of truth: record, read state, history, preferences). Then `NotificationsService.pushToDevices()` sends to Web Push (browsers, existing) and queues a native push job. A push failure can never fail the creation of a notification.

Native Android: the job `mobile-push` runs on the EXISTING `notification-email` Bull queue (no new queue, worker or server), carries only ids, and is retried by Bull with the existing exponential backoff (5 attempts). The processor reloads the notification and the person's preview choice, then `MobilePushService.deliver()` calls Google FCM HTTP v1 directly. If the queue itself is unavailable, one inline attempt (2 tries) is made instead. The APNs sender exists but is inactive until configured. No Expo push service.

Tapping a notification: the app signs the person in first if needed, opens the Alerts tab, marks it read, then opens the record:
- Issues: native Issue Details screen, loaded through the existing issues API for the signed-in person. 404 shows "no longer exists", 401/403 shows "you don't have access", offline and other errors have their own messages. Opening it as the assignee follows the existing server rule (first open moves the issue to Under Review); the app adds no workflow.
- Everything else (RFIs, drawings, tasks, submittals, QA/QC, snagging, approvals, meetings): the exact M4OS web page in an in-app viewer (WebView). Only M4OS pages load there; other links go to the phone browser. The viewer keeps its own cookies, so the first open may ask for the normal M4OS web sign-in once.
- A payload is never proof of access: the server decides when the record loads.
- Never falls back to the homepage; with nothing to open, the Alerts list is shown.

## 1a. Lock-screen privacy (native Android AND Web Push)
Default for both: title `M4OS`, body `You have a new notification.` Nothing else is visible: no project, issue, document or person names, no storage links. There is no second payload field carrying the full text; the web payload has exactly `title, body, url, tag, priority`, where `url` and `tag` hold only opaque ids. Full details are shown only in the signed-in Notification Center.

The person may choose "Title only" or "Full text" (Profile in the app, Preferences on the Notifications web page). It is one per-user setting, stored server-side and applied by the server when the push is built; it applies to Web Push and to Android. Existing browser subscriptions are unchanged; they simply receive the generic text from now on.

## 1b. Phone lifecycle
1. Switch notifications off on the phone (Profile switch): the phone's entry is deleted on the server and an opt-out is kept for this account on the phone. Nothing is sent. No clean-up needed.
2. Remove this phone (Profile > Remove on "(this phone)"): same as 1, plus a confirmation.
3. Switch on again on the same phone: the app registers again (the explicit action is allowed to re-enrol); no app-data clearing needed.
4. Remove one of your OTHER phones from the phone list: the entry is kept as "removed". Pushes stop at once. That phone cannot quietly register itself again (app start and token refresh get `DEVICE_REMOVED` and stop); only the person turning notifications on there re-enrols it.
5. Administrator removes a phone (company admin and above): the entry is kept as "blocked by an administrator" and the token is blanked. The block follows the TOKEN (a stored fingerprint), so a new installation id, an explicit "turn on", or another account of the same company cannot get around it. Only an administrator pressing "Allow again" lifts it. A reinstalled app normally receives a new token and is then treated as a new phone.
6. Sign-out: the phone's entry for that person is deleted (best effort). Signing in as another person on the same phone moves the token to the new person even if the sign-out call failed (the server removes the old holder), so the previous account stops receiving. Opt-out and removal state are stored per account on the phone, so they never carry over to the next person.
7. A person's phones are only visible to that person; administrators see every phone in their own company. Nothing crosses companies (row-level security).

## 1c. Duplicates, collapse keys and offline behaviour
1. No FCM `collapse_key` and no APNs `apns-collapse-id` are sent. Collapse keys are not a delivery guarantee and a unique id per notification would be a misuse; using a shared key would silently drop unrelated notifications while the phone is offline.
2. Duplicate prevention is ours: before sending, each phone row records the last notification id handed to FCM (an atomic claim). A repeated job or retry for the same notification and phone is skipped. If the send fails, the claim is released so the retry can deliver. The notification id also travels as the Android notification `tag`, so if a duplicate ever slipped through, the phone replaces rather than stacks it.
3. The notification id stays in the data payload; the app uses it to mark the right notification read.
4. Offline: per Firebase's documentation (message lifespan), FCM stores messages for an offline device and delivers pending messages when it reconnects, and discards them after the time-to-live (we send 24 hours; the platform maximum is 4 weeks) or if the device never reconnects. Because we send no collapse key, separate notifications are stored separately and all arrive. We have not verified Firebase's limits on the number of stored messages per device, so do not rely on a specific figure. The M4OS Alerts list is the source of truth: anything FCM drops is still in the list when the app opens, and the app refreshes the unread count each time it returns to the foreground.

## 1d. Timeouts and failures
Every outbound request has a 10 second limit (FCM token call, FCM send, APNs connect/request/response, Web Push); a stalled connection becomes a transient failure and cannot hang a job.
| Failure | Examples | Behaviour |
|---|---|---|
| invalid token | FCM 404/UNREGISTERED, APNs 410/BadDeviceToken | phone entry deleted, never retried |
| auth | FCM 401/403, APNs 401/403, rejected service account | logged as an error for the operator, not retried, phone entry kept |
| rate limited | HTTP 429 | retried with backoff |
| transient | 5xx, timeout, network failure, expired APNs token | retried with backoff |
| other | anything else | recorded, not retried |
One failing phone never blocks the others (each is isolated). After a transient failure the Bull job fails and is retried by Bull; the per-phone claim guarantees phones that already received it are not sent a second copy.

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

## 4. Android physical-device test (the only test that proves delivery) - NOT YET PERFORMED
No Firebase project, Android device or iPhone was available when this was written, so everything below is OUTSTANDING and nothing in this repository claims it was run. Run it on a development APK against staging or production API with `FCM_SERVICE_ACCOUNT_JSON` set.
1. Build the dev APK with `GOOGLE_SERVICES_JSON` supplied; install it. Expected: app opens; permission prompt on first sign-in.
2. Sign in, accept permission. Profile > Phone notifications shows the switch on and your phone as "(this phone)". Check in the database that a token row exists (do not copy the token anywhere).
3. Lock the phone, close the app, assign an issue to the test user from another account. Expected on the lock screen: "M4OS / You have a new notification." and nothing else.
4. Tap it: Alerts tab then the native Issue Details for that issue. Repeat with an RFI: the in-app web page.
5. Foreground (no banner, list and badge refresh) and background (banner; tap opens the record).
6. Switch notifications off in Profile, create one; expect nothing. Switch on; create one; expect delivery (same phone, no app-data clearing).
7. Sign out; create one for the first user; expect nothing. Sign in as a second user; create one for each; expect only the second user's.
8. As admin, remove the phone from the web/another phone; expect pushes stop at once and the phone shows "blocked by an administrator"; app restart does not bring it back; "Allow again" then switching on in the app restores it.
9. Airplane mode, create two notifications, back online: expect both to arrive (separate notifications are both kept by FCM).
10. Tap the same notification twice, and relaunch the app after a tap: expect the record to open once, not repeatedly.
Record device model, Android version, result per step. Until this passes on a real device, FCM delivery is unverified.

## 5. iPhone Web Push verification - NOT YET PERFORMED (no iPhone available)
Requirements (WebKit): web apps added to the Home Screen on iOS/iPadOS 16.4 or later; the notification permission must be requested after a tap.
1. iPhone on iOS 16.4+. Open m4os.com in Safari > Share > Add to Home Screen. Open it from the Home Screen icon (not from Safari).
2. Sign in, turn on notifications from the web app's switch.
3. Lock the phone; create a notification for that user. Expected: "M4OS / You have a new notification." and nothing else. Tap it; expect the exact page.
4. In Preferences choose "Title only", repeat; expected: the title appears. Set back to hidden.
Record iPhone model and iOS version. The generic default is verified by automated tests of the payload only; what iOS itself displays is not yet observed. No Apple Developer account, APNs key or other cost is involved.

## 6. Future iOS (APNs) path
`ApnsSender` is implemented and inactive. To enable later: pay for the Apple Developer Program, create an APNs key (.p8), set `APNS_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`, `APNS_PRODUCTION` on Render, add the push entitlement in the iOS build, ship an iOS build. No redesign. Not tested against Apple.

## 7. Known limitations
1. If a phone's session expires silently, it still receives that person's (generic) pushes until they sign out/in or remove the phone. The server cannot be told.
2. Android battery savers on some brands delay pushes.
3. The in-app web viewer may need one web sign-in. A seamless handoff would need a new server-side one-time sign-in code, deliberately not built.
4. No native screens besides Issues. Issue screen is read-only.
5. Web Push on iPhone requires the Home Screen web app and iOS 16.4+; browsers that do not support it get no push.
6. The server cannot see a phone's local state: a person who clears app data loses the local opt-out and removal markers; the server still refuses removed or blocked phones, so the worst case is a refused registration, never a quiet re-enrolment.

## 8. Production steps (NOT executed; need owner approval each)
1. Review and merge the PR.
2. In a reviewed change, raise `APPROVED_MIGRATION_CEILING` to 127 and move `src/database/pending-migrations/127_mobile_push_devices.sql` into `migrations/`.
3. Deploy; the pre-deploy runner applies 127 (additive, idempotent, new table only).
4. Set `FCM_SERVICE_ACCOUNT_JSON` on Render; redeploy.
5. Build the Android app; run section 4; pilot with a few staff; then roll out.
