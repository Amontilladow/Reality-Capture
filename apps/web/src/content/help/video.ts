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

// Short task videos. Each belongs to one or more tutorials (by slug).
export interface TaskVideo {
  id: string;
  title: string;
  src: string;
  captions: string;
  poster: string;
  durationSeconds: number;
  articleSlugs: string[];
}

const taskVideo = (id: string, title: string, durationSeconds: number, articleSlugs: string[]): TaskVideo => ({
  id, title, durationSeconds, articleSlugs,
  src: `/learning/tasks/${id}.mp4`,
  captions: `/learning/tasks/${id}.en.vtt`,
  poster: `/learning/tasks/${id}-poster.jpg`,
});

export const TASK_VIDEOS: TaskVideo[] = [
  taskVideo('register-a-drawing', 'How to register a drawing', 79, ['registering-a-drawing']),
  taskVideo('import-a-drawing-package', 'How to import a drawing package', 81, ['importing-a-drawing-package', 'reviewing-flagged-imports']),
  taskVideo('raise-and-close-an-ncr', 'How to raise and close an NCR', 117, ['raising-a-qaqc-record', 'responding-to-and-closing-a-qaqc-record']),
  taskVideo('run-a-gis-check', 'How to run a GIS check', 75, ['running-a-gis-check']),
];

export function getTaskVideo(slug: string): TaskVideo | undefined {
  return TASK_VIDEOS.find((t) => t.articleSlugs.includes(slug));
}
