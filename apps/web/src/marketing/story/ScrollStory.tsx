import { useEffect, useRef, useState, type CSSProperties } from 'react';
import './scroll-story.css';

// The home page's one scroll moment: a single location goes from captured, to
// raised, to closed, to reported as the visitor scrolls. The wording is what
// the page already published; the drawing is an illustration, not a screenshot.
const STEPS = [
  { label: 'Capture', body: '360° photos, standard photos, and video, registered against a precise location.' },
  { label: 'Coordinate', body: 'Issues, snags, and RFIs raised against the drawing and location they relate to.' },
  { label: 'Resolve', body: 'A two-step close: responded to, then confirmed by a different person.' },
  { label: 'Report', body: 'Risk scores and progress reports built from project records.' },
];

/** `--at` is the scroll progress (0 to 1) at which a part of the drawing appears. */
const at = (p: number) => ({ '--at': p }) as CSSProperties;

export function ScrollStory() {
  const ref = useRef<HTMLElement>(null);
  const [live, setLive] = useState(false);
  const [step, setStep] = useState(0);

  // Without this effect (prerender, no JavaScript, very short screens) the
  // section is an ordinary block with the finished drawing and all four steps.
  useEffect(() => {
    const el = ref.current;
    if (!el || !window.matchMedia) return;
    const tall = window.matchMedia('(min-height: 600px)');
    let frame = 0;
    const draw = () => {
      frame = 0;
      if (!tall.matches) return;
      const { top, height } = el.getBoundingClientRect();
      const p = Math.min(1, Math.max(0, -top / Math.max(1, height - window.innerHeight)));
      el.style.setProperty('--p', p.toFixed(4));
      setStep(Math.min(STEPS.length - 1, Math.floor(p * STEPS.length)));
    };
    const schedule = () => { frame ||= requestAnimationFrame(draw); };
    const apply = () => {
      setLive(tall.matches);
      if (!tall.matches) el.style.removeProperty('--p');
      schedule();
    };
    apply();
    tall.addEventListener?.('change', apply);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      cancelAnimationFrame(frame);
      tall.removeEventListener?.('change', apply);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, []);

  // The pinned height only exists once `data-live` has rendered, so measure again.
  useEffect(() => { if (live) window.dispatchEvent(new Event('resize')); }, [live]);

  return (
    <section ref={ref} id="how-it-works" aria-labelledby="story-title" className="story scroll-mt-6" data-live={live || undefined}>
      <div className="story-pin">
        <div className="panel story-card p-6 sm:p-10">
          <div className="story-copy">
            <p className="eyebrow">How it works</p>
            <h2 id="story-title" className="mt-2 text-3xl font-bold tracking-tight">How it fits together</h2>
            <ol className="story-steps mt-6">
              {STEPS.map((s, i) => (
                <li key={s.label} data-active={i === step || undefined} className="border-t border-ink-100/15 pt-4">
                  <h3 className="text-lg font-bold">
                    <span className="tabular-nums text-ink-500 mr-2">{i + 1}.</span>{s.label}
                  </h3>
                  <p className="text-sm text-ink-300 leading-relaxed mt-2">{s.body}</p>
                </li>
              ))}
            </ol>
          </div>
          <figure className="story-figure">
            <Plan />
            <figcaption className="text-xs text-ink-500 text-center mt-2">Illustration: one room, followed from capture to report</figcaption>
          </figure>
          <div className="story-bar" aria-hidden="true"><span /></div>
        </div>
      </div>
    </section>
  );
}

function Plan() {
  return (
    <svg viewBox="0 0 600 480" className="story-plan" aria-hidden="true">
      {/* The floor plan, drawn by the first scroll */}
      {['plan-ghost', 'plan-walls'].map((layer) => (
        <g key={layer} className={layer}>
          <path pathLength={1} d="M40 40H560V320H40Z" />
          <path pathLength={1} d="M230 40V140M230 200V320M230 190H300M360 190H560M420 40V190" />
        </g>
      ))}
      <g className="plan-names" textAnchor="middle">
        <text x="135" y="76">Lobby</text>
        <text x="325" y="76">Room 12</text>
        <text x="490" y="76">Store</text>
      </g>

      {/* 1. Capture */}
      <g className="beat" style={at(0.08)}>
        <circle cx="325" cy="130" r="34" className="plan-halo" />
        <circle cx="325" cy="130" r="18" className="plan-pin" />
        <text x="325" y="136" textAnchor="middle" className="plan-pin-text">360°</text>
      </g>

      {/* 2. Coordinate: an issue pinned on the same plan */}
      <g className="beat" style={at(0.28)}>
        <path d="M420 130H480V228" className="plan-leader" />
        <circle cx="420" cy="130" r="10" className="plan-flag" />
        <rect x="368" y="228" width="184" height="72" rx="12" className="plan-card" />
        <text x="392" y="258" className="plan-strong">Issue: door</text>
        <text x="392" y="284">Owner, deadline</text>
      </g>

      {/* 3. Resolve: two people, two ticks */}
      <g className="beat" style={at(0.52)}>
        <path d="M58 358l8 8 16-18" className="plan-tick" />
        <text x="94" y="366">Responded</text>
      </g>
      <g className="beat" style={at(0.62)}>
        <circle cx="420" cy="130" r="14" className="plan-closed" />
        <path d="M413 130l5 5 9-10" className="plan-closed-tick" />
        <path d="M58 406l8 8 16-18" className="plan-tick" />
        <text x="94" y="414">Confirmed by another person</text>
      </g>

      {/* 4. Report */}
      <g className="beat" style={at(0.76)}>
        <rect x="404" y="342" width="156" height="118" rx="12" className="plan-card" />
        <text x="420" y="372" className="plan-strong">Report</text>
        <path d="M420 440v-16M452 440v-28M484 440v-22M516 440v-44" className="plan-bars" />
      </g>
    </svg>
  );
}
