# VYRA by M4OS

**360° REALITY CAPTURE.** Android app (10+) that paints a 360° panorama live from the phone
camera, for site captures used in M4OS Reality Capture.
Languages: English, Arabic, Hindi, Malayalam, Bosnian.

## Use with M4OS Reality Capture

1. Capture and save in VYRA. Photos go to `Pictures/VYRA`.
2. Open the panorama and press **Send to M4OS**. In M4OS choose the project and camera location, then Upload.
3. In BIM + Reality, turn both panels to the same feature and press **Align view**.

Sending needs the M4OS app that accepts shared photos (`apps/android-twa`) or M4OS installed from the browser.
VYRA hands the file over and never signs in or uses the network. Uploading by hand in M4OS works as before.

Keep "Save as full 360° sphere" on: M4OS wraps 360° photos on a full sphere.

## Brand

The visual master is `artwork/01_APPROVED_MASTER_BOARD.png`. The app's colour artwork is cut from it.
Screen ground `#061629`, cyan `#14C8F2`, deep cyan `#0690C6`, amber `#FFA200` (accent only), white.

## Build

    gradle :app:testDebugUnitTest :app:assembleRelease

Set `SIGNING_KEYSTORE_PATH`, `SIGNING_STORE_PASSWORD`, `SIGNING_KEY_ALIAS` and
`SIGNING_KEY_PASSWORD` to sign with your own key; without them the release is debug-signed.

## Third-party notice

Derived from [Open360](https://github.com/BlackSingularities/Open360) 2.4.2 by Adam Rędzikowski,
MIT licence (see `LICENSE`, also shown inside the app). The notice must stay. Source comments
are partly in Polish.
