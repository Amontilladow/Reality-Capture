# VYRA by M4OS

**360° REALITY CAPTURE.** Android app (10+) that paints a 360° panorama live from the phone
camera, for site captures used in M4OS Reality Capture.
Languages: English, Arabic, Hindi, Malayalam, Bosnian.

## Use with M4OS Reality Capture

1. Capture and save in VYRA. Photos go to `Pictures/VYRA`.
2. In M4OS, open Reality Capture, upload, keep the type "360° photo", and choose the photo
   from the gallery (or pick VYRA in the file chooser to capture on the spot).
3. Place the capture in the BIM model or on a floor plan as usual.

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
