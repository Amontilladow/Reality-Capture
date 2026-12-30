import { useRef, type CSSProperties, type ReactNode } from 'react';
import type { PersonalSiteData } from './personal-site-data';
import type { RenderLink } from './PersonalSiteView';
import { Placeholder } from '../owner-profile/AboutDeveloperView';
import { leadingNumber, usePersonalSiteMotion } from './personal-site-motion';
import { M4OS_SIGN_IN_URL } from './personal-site-links';
import './personal-site.css';

// The personal website's home page, built to the owner's two references (30 Dec 2026): his own site, not a CV. A light
// first screen with an oversized greeting, his full name in heavy type crossing a cut-out portrait with a ghosted echo,
// a side label, thin connector lines from three real figures and a soft glow. Then a dark grid: condensed uppercase
// headlines, bracketed labels, one mint accent, image cards cropped from his own photograph with moving light streaks,
// and his major projects, each linking to the project's own official page. Only published figures are counted up.

const has = (s: string | undefined | null) => !!s && s.trim() !== '';
const v = (vars: Record<string, string>) => vars as CSSProperties;

function Reveal({ children, delay = 0, className = '' }: { children: ReactNode; delay?: number; className?: string }) {
  return <div data-reveal className={`ps-reveal ${className}`} style={v({ '--d': `${delay}ms` })}>{children}</div>;
}

function Figure({ value, label }: { value: string; label: string }) {
  const n = leadingNumber(value);
  return (
    <div className="min-w-0">
      <p className="ps-figure whitespace-nowrap tabular-nums">
        {n ? (
          <>
            {n.before && <span className="text-base font-medium tracking-normal">{n.before}</span>}
            <span data-count={n.n}>{n.n}</span>
            {n.after.startsWith(' ') ? <span className="pl-2 text-base font-medium tracking-normal">{n.after.trim()}</span> : n.after}
          </>
        ) : value}
      </p>
      <span aria-hidden="true" className="ps-figure-bar" />
      <p className="pt-2 text-xs uppercase leading-tight tracking-wide text-[#333]">{label}</p>
    </div>
  );
}

function Shot({ src, crop, caption, className = '', delay = 0 }: {
  src: string; crop: { z: string; o: string; t: string; h: string; s: string }; caption: string; className?: string; delay?: number;
}) {
  return (
    <Reveal delay={delay} className={className}>
      <figure>
        <div className="ps-shot aspect-[4/5]" style={v({ '--z': crop.z, '--o': crop.o })}>
          <img src={src} alt="" loading="lazy" />
          <div className="ps-ghost-strip" aria-hidden="true"><img src={src} alt="" style={v({ '--z': crop.z, '--o': crop.o })} /></div>
          <span aria-hidden="true" className="ps-streak" style={v({ '--t': crop.t, '--h': crop.h, '--s': crop.s, '--d': `${delay}ms` })} />
        </div>
        <figcaption className="ps-cond flex items-center justify-between pt-2 text-xs text-white/80">{caption}<span aria-hidden="true">•</span></figcaption>
      </figure>
    </Reveal>
  );
}

export function PersonalSiteHome({ data, preview, renderLink, photoUrl }: {
  data: PersonalSiteData;
  preview: boolean;
  renderLink: RenderLink;
  photoUrl?: string | null;
}) {
  const root = useRef<HTMLDivElement>(null);
  usePersonalSiteMotion(root, [data]);
  const s = data.personalSite;
  const words = data.displayName.split(' ');
  const lastLine = words.length > 1 ? words.pop()! : '';
  const firstLine = words.join(' ');
  const projects = (preview ? s.portfolio : s.portfolio.filter((p) => p.authorised !== false))
    .filter((p) => preview || has(p.url)).slice(0, 8);
  const figures = [...s.keyFacts.filter((k) => leadingNumber(k.value)), ...s.keyFacts.filter((k) => !leadingNumber(k.value))].slice(0, 3);
  const photo = data.hasPhoto && photoUrl ? photoUrl : null;
  const topics = data.profile.filter((p) => has(p.text));
  const year = new Date().getFullYear();

  return (
    <div ref={root} className="ps-root overflow-x-clip">
      {/* ── First screen ───────────────────────────────────────────────────────────── */}
      <section className="ps-hero relative overflow-hidden lg:h-[calc(100svh-3.5rem)] lg:min-h-[46rem]">
        <div aria-hidden="true" className="absolute inset-y-0 left-0 hidden w-16 flex-col items-center justify-between border-r border-[#CFCBC4] py-8 lg:flex">
          <span className="ps-vert text-xs uppercase text-[#333]">{has(s.location) ? s.location : 'Engineering and construction'}</span>
          <span className="ps-vert text-xs text-[#333]">© {year}</span>
        </div>

        {photo && (
          <div className="pointer-events-none absolute inset-0 hidden lg:block">
            <div aria-hidden="true" className="ps-glow absolute bottom-[8%] right-[8%] h-[70%] w-[38%]" />
            <div aria-hidden="true" className="ps-par-2 absolute bottom-0 right-[22%] h-[94%] w-[44%] opacity-20 blur-[2px]">
              <img src={photo} alt="" className="ps-in-up h-full w-full object-contain object-bottom" style={v({ '--d': '120ms' })} />
            </div>
            <svg aria-hidden="true" className="absolute inset-0 h-full w-full" preserveAspectRatio="none" viewBox="0 0 100 100">
              <path d="M8 64 H34 L44 52 H62" fill="none" stroke="#9A968F" strokeWidth=".08" vectorEffect="non-scaling-stroke" />
              <path d="M20 86 H40 L48 74 H64" fill="none" stroke="#9A968F" strokeWidth=".08" vectorEffect="non-scaling-stroke" />
              <path d="M66 22 V80 H96" fill="none" stroke="#9A968F" strokeWidth=".08" vectorEffect="non-scaling-stroke" />
            </svg>
            <div className="absolute bottom-0 right-[6%] z-20 h-[97%] w-[48%]">
              <img src={photo} alt="" className="ps-in-up ps-par-1 h-full w-full object-contain object-bottom" style={v({ '--d': '250ms' })} />
            </div>
          </div>
        )}

        <div className="mx-auto max-w-7xl px-4 pb-8 pt-8 sm:px-6 lg:pl-24 lg:pr-8">
          <p className="ps-hello ps-in-left" aria-hidden="true">Hello,</p>
          <h1 className="ps-cond ps-name relative mt-6">
            <span className="ps-in-left relative z-0 block" style={v({ '--d': '150ms' })}>{firstLine}</span>{' '}
            <span className="ps-in-left ps-par-3 relative z-30 block text-white mix-blend-difference" style={v({ '--d': '300ms' })}>{lastLine}</span>
          </h1>

          {photo ? (
            <div className="relative z-20 -mt-4 h-96 lg:hidden">
              <img src={photo} alt={`Photograph of ${data.displayName}`} className="ps-in-up h-full w-full object-contain object-bottom" style={v({ '--d': '250ms' })} />
            </div>
          ) : preview ? (
            <div className="mt-8 lg:w-96"><Placeholder>professional photograph</Placeholder></div>
          ) : null}

          <div className="relative z-30 mt-8 max-w-md space-y-6 lg:mt-8">
            <p className="ps-in-left text-lg text-[#222]" style={v({ '--d': '450ms' })}>
              {has(data.headline) ? data.headline : preview ? <Placeholder>professional headline</Placeholder> : null}
            </p>
            {figures.length === 0 && preview && <Placeholder>key facts</Placeholder>}
            {figures.length > 0 && (
              <div className="ps-in-left grid grid-cols-3 gap-6" style={v({ '--d': '550ms' })}>
                {figures.map((k) => <Figure key={k.label} value={k.value} label={k.label} />)}
              </div>
            )}
            <div className="ps-in-left flex flex-wrap gap-4" style={v({ '--d': '650ms' })}>
              {renderLink('experience', <span data-magnet className="ps-btn ps-btn-light ps-magnet">[ My experience <span className="ps-arrow">↗</span> ]</span>, '', false)}
            </div>
          </div>

          <div aria-hidden="true" className="absolute bottom-6 left-24 z-30 hidden items-center gap-24 text-xs text-[#333] lg:flex">
            <span>Scroll down</span>
            <span className="flex items-center gap-2">Discover more <span className="ps-bob">↓</span>
              <span className="ps-spin ml-2 inline-block h-4 w-4 rounded-full border border-dotted border-[#333]" />
            </span>
          </div>
        </div>
      </section>

      {/* ── Dark editorial grid ───────────────────────────────────────────────────── */}
      <section className="ps-dark">
        <div className="mx-auto max-w-7xl space-y-24 px-4 py-24 sm:px-6 lg:px-24">
          <div className="grid gap-10 lg:grid-cols-[1.5fr_1fr] lg:items-start">
            <Reveal>
              <p className="ps-label pb-4">[ about ]</p>
              <h2 className="ps-cond ps-headline">{has(s.tagline) ? s.tagline : preview ? <Placeholder>tagline</Placeholder> : data.headline}</h2>
            </Reveal>
            <Reveal delay={150} className="space-y-8 lg:pt-10">
              <p className="text-sm leading-relaxed text-white/70 whitespace-pre-line">{s.executiveSummary || data.introduction || (preview ? <Placeholder>executive summary</Placeholder> : null)}</p>
              {has(data.linkedinUrl) && (
                <a href={data.linkedinUrl} target="_blank" rel="noopener noreferrer" data-magnet className="ps-btn ps-magnet">[ LinkedIn <span className="ps-arrow">↗</span> ]</a>
              )}
            </Reveal>
          </div>

          {photo && topics.length > 0 && (
            <div className="grid grid-cols-2 gap-6 lg:grid-cols-4 lg:items-start">
              <Shot src={photo} caption={topics[0]?.topic ?? ''} crop={{ z: '2.1', o: '50% 18%', t: '34%', h: '9%', s: '4.8s' }} />
              <Shot src={photo} caption={topics[1]?.topic ?? ''} crop={{ z: '2.6', o: '30% 88%', t: '58%', h: '7%', s: '5.6s' }} className="lg:mt-24" delay={150} />
              <Shot src={photo} caption={topics[2]?.topic ?? ''} crop={{ z: '1.7', o: '62% 40%', t: '26%', h: '12%', s: '4.2s' }} className="lg:mt-48" delay={300} />
              <Shot src={photo} caption={topics[5]?.topic ?? topics[3]?.topic ?? ''} crop={{ z: '2.3', o: '56% 22%', t: '44%', h: '8%', s: '5.1s' }} className="lg:-mt-8" delay={450} />
            </div>
          )}

          {(projects.length > 0 || preview) && (
            <div className="grid gap-10 lg:grid-cols-[1fr_2fr]">
              <Reveal>
                <p className="ps-label pb-4">[ projects ]</p>
                <h2 className="ps-cond ps-headline">Major projects</h2>
              </Reveal>
              <div>
                {projects.length === 0 && <Placeholder>major projects, each with a link to its official page</Placeholder>}
                <ul className="border-t border-white/15">
                  {projects.map((p, i) => {
                    const inner = (
                      <>
                        <div className="min-w-0">
                          <p className="ps-cond text-2xl leading-tight">{p.title}</p>
                          <p className="pt-2 text-xs text-white/55">{[p.location, p.period, p.role].filter(has).join(' · ')}</p>
                          {preview && p.authorised === false && <p className="pt-2 text-xs text-warn">Hidden on the public site</p>}
                        </div>
                        {has(p.url) ? <span className="ps-arrow shrink-0 text-xl text-[var(--mint)]">↗</span> : preview ? <span className="text-xs text-warn">No official link yet</span> : null}
                      </>
                    );
                    return (
                      <Reveal key={p.title} delay={(i % 4) * 80}>
                        <li className="border-b border-white/15">
                          {has(p.url)
                            ? <a href={p.url} target="_blank" rel="noopener noreferrer" className="ps-row flex items-center justify-between gap-6 py-6">{inner}</a>
                            : <div className="ps-row flex items-center justify-between gap-6 py-6">{inner}</div>}
                        </li>
                      </Reveal>
                    );
                  })}
                </ul>
              </div>
            </div>
          )}

          {topics.length > 0 && (
            <div className="grid gap-10 border-t border-white/15 pt-16 lg:grid-cols-[1fr_2fr]">
              <Reveal><h2 className="ps-cond ps-headline">How I work</h2></Reveal>
              <dl className="grid gap-x-12 gap-y-10 sm:grid-cols-2">
                {topics.map((p, i) => (
                  <Reveal key={p.topic} delay={(i % 2) * 120}>
                    <dt className="ps-cond pb-2 text-sm text-[var(--mint)]">{p.topic}</dt>
                    <dd className="text-sm leading-relaxed text-white/70">{p.text}</dd>
                  </Reveal>
                ))}
              </dl>
            </div>
          )}
        </div>
      </section>

      {/* ── M4OS ──────────────────────────────────────────────────────────────────── */}
      <section className="overflow-hidden border-t border-white/10 bg-[#0E0F11] py-16 text-white">
        <div aria-hidden="true" className="ps-marquee select-none">
          {Array.from({ length: 6 }, (_, i) => <span key={i} className="ps-cond ps-name pr-16 text-transparent [-webkit-text-stroke:1px_rgba(255,255,255,.4)]">M4OS</span>)}
        </div>
        <div className="mx-auto grid max-w-7xl gap-8 px-4 pt-8 sm:px-6 lg:grid-cols-[1.5fr_1fr] lg:items-end lg:px-24">
          <Reveal>
            <p className="ps-label pb-4">[ m4os ]</p>
            <p className="max-w-measure text-xl text-white/80">{data.productVision}</p>
          </Reveal>
          <Reveal delay={150}>
            <div className="flex flex-wrap gap-4 lg:justify-end">
              {renderLink('m4os', <span data-magnet className="ps-btn ps-magnet">[ The M4OS story <span className="ps-arrow">↗</span> ]</span>, '', false)}
              <a href={M4OS_SIGN_IN_URL} data-magnet className="ps-btn ps-magnet bg-white">[ Enter M4OS <span className="ps-arrow">↗</span> ]</a>
            </div>
          </Reveal>
        </div>
      </section>
    </div>
  );
}
