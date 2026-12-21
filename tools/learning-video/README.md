# Learning video builder

Records the running web app and builds the narrated walkthrough (MP4 + SRT + VTT).
Needs: Python 3, `playwright` (+ chromium), `piper-tts`, `numpy`, `ffmpeg`, a Piper voice (.onnx).
Run the app locally with a synthetic project (never a real one), then:

    RC_BASE_URL=http://127.0.0.1:5173 RC_DEMO_EMAIL=... RC_DEMO_PASSWORD=... \
    RC_PROJECT_ID=<id> RC_VOICE_MODEL=/path/voice.onnx RC_WORK_DIR=/tmp/rc-video \
    RC_ASSETS_DIR=<dir with a new-revision PDF named MHT-S-101_<letter>.pdf> \
    python3 tools/learning-video/build_video.py

Edit sentences in `narration.py`. The revision letter used in the "Add revision" scene must be unused on the demo drawing. Copy outputs into `apps/web/public/learning/` and update `content/help/video.ts` from `video-meta.json`. A placeholder MP4 must exist at that path first (the Help scene shows the player).

## Task videos
Other narration modules: `RC_NARRATION=narration_register|narration_ncr|narration_gis|narration_import`. Set `RC_TASK_PDF` to the file the scene uploads and `RC_TASK_NO` to the drawing number. The local GIS service needs `M4ADM_ALLOW_NO_SECRET=1` (local development only). Re-takes need the demo record removed first (the drawing number must be unique; delete the NCR).
