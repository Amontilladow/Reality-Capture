# Orbit 360

Android app (10+) that paints a 360° panorama live from the phone camera, for site captures
used in M4OS Reality Capture. Languages: English, Arabic, Hindi, Malayalam, Bosnian.

## Use with M4OS Reality Capture

1. Capture and save in Orbit 360. Photos go to `Pictures/Orbit360`.
2. In M4OS, open Reality Capture, upload, keep the type "360° photo", and choose the photo
   from the gallery (or pick Orbit 360 in the file chooser to capture on the spot).
3. Place the capture in the BIM model or on a floor plan as usual.

Keep "Save as full 360° sphere" on: M4OS wraps 360° photos on a full sphere.

## Build

    gradle :app:testDebugUnitTest :app:assembleRelease

Set `SIGNING_KEYSTORE_PATH`, `SIGNING_STORE_PASSWORD`, `SIGNING_KEY_ALIAS` and
`SIGNING_KEY_PASSWORD` to sign with your own key; without them the release is debug-signed.

## Origin

Derived from [Open360](https://github.com/BlackSingularities/Open360) 2.4.2 by Adam Rędzikowski,
MIT licence (see `LICENSE`, also shown inside the app). Changes: new name, logo and languages;
removed the original update server, crash/feedback upload and donation links; added the
full-sphere save option. Source comments are still in Polish.
