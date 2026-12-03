import { forwardRef, useCallback, useImperativeHandle, useRef, useState } from 'react';
import { INTRO_VIDEO, VIDEO_CHAPTERS, formatDuration } from '../../content/help/video';

export interface PlayerVideo { src: string; captions: string; poster: string; durationSeconds: number; title: string }

export interface HelpVideoHandle { seekTo: (seconds: number) => void }

// The Learning Center's embedded walkthrough. Uses the browser's own video
// element (play/pause, volume, full screen, timeline seeking and subtitle
// menu come from it), so there is no external player dependency. Never
// autoplays: playback starts only when the user presses Play.
export const HelpVideoPlayer = forwardRef<HelpVideoHandle, { compact?: boolean; video?: PlayerVideo }>(function HelpVideoPlayer({ compact, video = INTRO_VIDEO }, ref) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [started, setStarted] = useState(false);
  const [duration, setDuration] = useState(video.durationSeconds);

  const play = useCallback(() => {
    setStarted(true);
    void videoRef.current?.play().catch(() => { /* the user can use the native controls */ });
  }, []);

  const seekTo = useCallback((seconds: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = seconds;
    setStarted(true);
    void v.play().catch(() => undefined);
  }, []);

  useImperativeHandle(ref, () => ({ seekTo }), [seekTo]);

  return (
    <div className="space-y-4">
      <div className="relative w-full overflow-hidden rounded-xl border border-base-600 bg-black" style={{ aspectRatio: '16 / 9' }}>
        <video
          ref={videoRef}
          className="absolute inset-0 w-full h-full"
          controls
          playsInline
          preload="metadata"
          poster={video.poster}
          aria-label={video.title}
          onLoadedMetadata={(e) => { setState('ready'); setDuration(e.currentTarget.duration); }}
          onError={() => setState('error')}
          onPlay={() => setStarted(true)}
        >
          <source src={video.src} type="video/mp4" />
          <track kind="subtitles" srcLang="en" label="English" src={video.captions} default />
        </video>

        {state === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-sm text-ink-300 pointer-events-none" role="status">
            Loading video…
          </div>
        )}

        {state === 'ready' && !started && (
          <button
            type="button"
            onClick={play}
            aria-label={`Play video: ${video.title}`}
            className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/40 hover:bg-black/30 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-4px]"
          >
            <span className="flex items-center justify-center w-16 h-16 rounded-full bg-signal text-on-signal shadow-lg">
              <svg viewBox="0 0 24 24" className="w-7 h-7 ml-2" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
            </span>
            <span className="text-sm font-medium text-white">Play video{duration ? ` · ${formatDuration(duration)}` : ''}</span>
          </button>
        )}

        {state === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-base-900 p-6 text-center" role="alert">
            <p className="text-sm text-ink-100">The video could not be loaded.</p>
            <p className="text-xs text-ink-500 max-w-measure">Check your connection and reload the page. The written tutorials below contain the same steps.</p>
            <a href={video.src} className="text-xs text-blueprint hover:text-blueprint-hover underline">Open the video file directly</a>
          </div>
        )}
      </div>

      {!compact && video === INTRO_VIDEO && VIDEO_CHAPTERS.length > 0 && (
        <div>
          <div className="field-label mb-2">Chapters</div>
          <ul className="flex flex-wrap gap-2">
            {VIDEO_CHAPTERS.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => seekTo(c.start)}
                  className="btn-secondary !px-4 !py-2 text-xs"
                >
                  <span className="tabular-nums text-ink-500 mr-2">{formatDuration(c.start)}</span>{c.title}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
});
