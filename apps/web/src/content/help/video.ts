// The introductory walkthrough video. Files live in apps/web/public/learning/
// and are served by the same static site as the app, so the path is
// stable across deployments (no local file paths).
export const INTRO_VIDEO = {
  src: '/learning/reality-capture-walkthrough.mp4',
  captions: '/learning/reality-capture-walkthrough.en.vtt',
  captionsSrt: '/learning/reality-capture-walkthrough.en.srt',
  poster: '/learning/reality-capture-walkthrough-poster.jpg',
  durationSeconds: 311, // from the produced file; regenerate with tools/learning-video/build_video.py
  title: 'Welcome to Reality Capture: product walkthrough',
};

export interface VideoChapter { id: string; title: string; start: number }
// Start times (seconds) come from the video build script (video-meta.json).
export const VIDEO_CHAPTERS: VideoChapter[] = [
  { id: 'intro', title: 'Introduction', start: 4 },
  { id: 'navigation', title: 'Dashboard and navigation', start: 28 },
  { id: 'drawings', title: 'Site drawings', start: 71 },
  { id: 'records', title: 'Issues, RFIs and QA/QC', start: 163 },
  { id: 'advanced', title: 'Models, GIS and reports', start: 199 },
  { id: 'help', title: 'Getting help', start: 271 },
];

export function formatDuration(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = Math.round(totalSeconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
