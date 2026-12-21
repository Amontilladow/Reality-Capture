import { useEffect, useMemo, useRef, useState } from 'react';
import { SIZE_RANGE, SPEED_RANGE, formatClock, type PromptLine, type PrompterSettings } from '../../lib/prompter/script';

// The prompter itself. It uses inline styles only, so the same component can be
// drawn in this page or in a floating window that does not share the page's CSS.

const MARKER_AT = 0.3; // the reading line sits this far down the window
const pxPerSecond = (s: PrompterSettings) => s.speed * s.size * 0.35;

const C = { bg: '#161616', dim: '#7c7c7c', now: '#ffffff', bar: '#262626', line: '#3a3a3a', cue: '#f2c14e', cueBg: '#3a2f12', ctl: '#d8d8d8' };

export function PrompterView({
  lines, playing, settings, positionRef, height, onPlayingChange, onSettingsChange, onClose, onRestart,
}: {
  lines: PromptLine[];
  playing: boolean;
  settings: PrompterSettings;
  positionRef: { current: number };
  height: number | string;
  onPlayingChange: (v: boolean) => void;
  onSettingsChange: (s: PrompterSettings) => void;
  onClose?: () => void;
  onRestart: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [left, setLeft] = useState(0);
  const [viewH, setViewH] = useState(300);
  const live = useRef({ playing, settings });
  live.current = { playing, settings };

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = positionRef.current;
    let raf = 0;
    let last = 0;
    let acc = positionRef.current;
    let lastCheck = 0;
    const frame = (t: number) => {
      const dt = last ? Math.min(0.1, (t - last) / 1000) : 0;
      last = t;
      const max = el.scrollHeight - el.clientHeight;
      if (live.current.playing) {
        // Honour a manual scroll (wheel or touch) by continuing from where it was left.
        if (Math.abs(el.scrollTop - acc) > 2) acc = el.scrollTop;
        acc = Math.min(max, acc + pxPerSecond(live.current.settings) * dt);
        el.scrollTop = acc;
        if (acc >= max) onPlayingChange(false);
      } else {
        acc = el.scrollTop;
      }
      positionRef.current = acc;
      if (t - lastCheck > 120) {
        lastCheck = t;
        const markerY = el.getBoundingClientRect().top + el.clientHeight * MARKER_AT;
        let found = 0;
        el.querySelectorAll<HTMLElement>('[data-i]').forEach((n) => {
          if (n.getBoundingClientRect().top <= markerY) found = Number(n.dataset.i);
        });
        setActive((p) => (p === found ? p : found));
        setViewH((p) => (p === el.clientHeight || !el.clientHeight ? p : el.clientHeight));
        setLeft(Math.max(0, (max - acc) / Math.max(1, pxPerSecond(live.current.settings))));
      }
      raf = el.ownerDocument.defaultView?.requestAnimationFrame(frame) ?? 0;
    };
    raf = el.ownerDocument.defaultView?.requestAnimationFrame(frame) ?? 0;
    return () => el.ownerDocument.defaultView?.cancelAnimationFrame(raf);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines]);

  const items = useMemo(() => lines.map((l, i) => ({ ...l, i })), [lines]);
  const set = (patch: Partial<PrompterSettings>) => onSettingsChange({ ...settings, ...patch });
  const clamp = (v: number, r: { min: number; max: number }) => Math.max(r.min, Math.min(r.max, v));

  const btn = { background: 'transparent', border: 0, color: C.ctl, cursor: 'pointer', padding: '6px 8px', fontSize: 14, fontFamily: 'inherit' } as const;

  return (
    <div
      tabIndex={0}
      role="region"
      aria-label="Prompter"
      onKeyDown={(e) => {
        if (e.key === ' ') { e.preventDefault(); onPlayingChange(!playing); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); set({ speed: clamp(settings.speed + 1, SPEED_RANGE) }); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); set({ speed: clamp(settings.speed - 1, SPEED_RANGE) }); }
      }}
      style={{ background: C.bg, color: C.dim, height, display: 'flex', flexDirection: 'column', fontFamily: 'system-ui, sans-serif', outline: 'none', borderRadius: 8, overflow: 'hidden' }}
    >
      <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>
        <div ref={box} style={{ position: 'absolute', inset: 0, overflowY: 'auto', scrollbarWidth: 'none', transform: settings.mirror ? 'scaleX(-1)' : undefined }}>
          <div ref={inner} style={{ padding: `${Math.round(viewH * MARKER_AT)}px 14px ${Math.round(viewH * (1 - MARKER_AT))}px`, textAlign: 'center', fontSize: settings.size, lineHeight: 1.35 }}>
            {items.length === 0 && <div style={{ fontSize: 15, color: C.dim }}>Add a script to start.</div>}
            {items.map((l) => {
              if (l.kind === 'gap') return <div key={l.i} data-i={l.i} style={{ height: settings.size * 0.8 }} />;
              if (l.kind === 'cue') {
                return (
                  <div key={l.i} data-i={l.i} style={{ margin: '8px auto', background: C.cueBg, color: C.cue, fontSize: Math.max(13, settings.size * 0.6), padding: '4px 10px', borderRadius: 6, display: 'inline-block' }}>
                    {l.text}
                  </div>
                );
              }
              const isNow = l.i === active;
              return (
                <div key={l.i} data-i={l.i} style={{ color: isNow ? C.now : C.dim, fontWeight: l.kind === 'heading' || isNow ? 600 : 400, margin: '2px 0' }}>
                  {l.text}
                </div>
              );
            })}
          </div>
        </div>
        <div aria-hidden="true" style={{ position: 'absolute', left: 0, top: `${MARKER_AT * 100}%`, width: 0, height: 0, borderTop: '6px solid transparent', borderBottom: '6px solid transparent', borderLeft: `8px solid ${C.cue}`, transform: 'translateY(-6px)', pointerEvents: 'none' }} />
        <div aria-hidden="true" style={{ position: 'absolute', right: 0, top: `${MARKER_AT * 100}%`, width: 0, height: 0, borderTop: '6px solid transparent', borderBottom: '6px solid transparent', borderRight: `8px solid ${C.cue}`, transform: 'translateY(-6px)', pointerEvents: 'none' }} />
      </div>
      <div style={{ background: C.bar, display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 2, padding: '2px 6px', color: C.ctl, fontSize: 12 }}>
        <button type="button" style={btn} aria-label={playing ? 'Pause' : 'Play'} onClick={() => onPlayingChange(!playing)}>{playing ? 'Pause' : 'Play'}</button>
        <button type="button" style={btn} aria-label="Back to start" onClick={onRestart}>Start</button>
        <button type="button" style={btn} aria-label="Slower" onClick={() => set({ speed: clamp(settings.speed - 1, SPEED_RANGE) })}>Slower</button>
        <span aria-label="Speed" style={{ minWidth: 14, textAlign: 'center' }}>{settings.speed}</span>
        <button type="button" style={btn} aria-label="Faster" onClick={() => set({ speed: clamp(settings.speed + 1, SPEED_RANGE) })}>Faster</button>
        <button type="button" style={btn} aria-label="Smaller text" onClick={() => set({ size: clamp(settings.size - 2, SIZE_RANGE) })}>A-</button>
        <button type="button" style={btn} aria-label="Bigger text" onClick={() => set({ size: clamp(settings.size + 2, SIZE_RANGE) })}>A+</button>
        <button type="button" style={{ ...btn, color: settings.mirror ? '#fff' : C.ctl }} aria-pressed={settings.mirror} onClick={() => set({ mirror: !settings.mirror })}>Mirror</button>
        <span style={{ padding: '0 6px', color: C.dim }}>{formatClock(left)} left</span>
        {onClose && <button type="button" style={btn} aria-label="Close prompter" onClick={onClose}>Close</button>}
      </div>
    </div>
  );
}
