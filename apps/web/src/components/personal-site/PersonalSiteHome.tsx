import { useRef, type CSSProperties, type ReactNode } from 'react';
import type { PersonalSiteData } from './personal-site-data';
import type { RenderLink } from './PersonalSiteView';
import { Placeholder } from '../owner-profile/AboutDeveloperView';
import { leadingNumber, usePersonalSiteMotion } from './personal-site-motion';
import { M4OS_SIGN_IN_URL } from './personal-site-links';
import { ProjectSketch } from './ProjectSketch';
import './personal-site.css';

// The personal website's home page, built to the owner's two references (30 Dec 2026): his own site, not a CV. A light
// first screen with an oversized greeting, his full name in heavy type crossing a cut-out portrait with a ghosted echo,
// a side label, thin connector lines from three real figures and a soft glow. Then a dark grid: condensed uppercase
// headlines, bracketed labels, one mint accent, and his major projects as cards with his own project images (a line
// drawing of the building type where he has none) and moving light streaks, each linking to the project's official
// page. A second portrait of his can sit beside How I work. Only published figures are counted up.

const has = (s: string | undefined | null) => !!s && s.trim() !== '';
const v = (vars: Record<string, string>) => vars as CSSProperties;

function Reveal({ children, delay = 0, className = '' }: { children: ReactNode; delay?: number; className?: string }) {
  return <div data-reveal className={`ps-reveal ${className}`} style={v({ '--d': `${delay}ms` })}>{children}</div>;
}

function Figure({ value, label }: { value: string; label: string }) {
  const n = leadingNumber(value);
  return (
    <div className="flex items-baseline gap-4">
      <span aria-hidden="true" className="h-px w-8 self-center bg-[#111]" />
      <p className="ps-figure whitespace-nowrap tabular-nums">
        {n ? (
          <>
            {n.before && <span className="text-base font-medium tracking-normal">{n.before}</span>}
            <span data-count={n.n}>{n.n}</span>
            {n.after.startsWith(' ') ? <span className="pl-2 text-base font-medium tracking-normal">{n.after.trim()}</span> : n.after}
          </>
        ) : value}
      </p>
      <p className="max-w-[10rem] text-xs font-semibold uppercase leading-tight text-[#333]">{label}</p>
    </div>
  );
}

export function PersonalSiteHome({ data, preview, renderLink, photoUrl, imageUrl }: {
  data: PersonalSiteData;
  preview: boolean;
  renderLink: RenderLink;
  photoUrl?: string | null;
  imageUrl?: (id: string) => string | null;
}) {
  const root = useRef<HTMLDivElement>(null);
  usePersonalSiteMotion(root, [data]);
  const s = data.personalSite;
  const words = data.displayName.split(' ');
  const lastLine = words.length > 1 ? words.pop()! : '';
  const firstLine = words.join(' ');
  const projects = (preview ? s.portfolio : s.portfolio.filter((p) => p.authorised !== false))
    .slice(0, 12);
  const figures = [...s.keyFacts.filter((k) => leadingNumber(k.value)), ...s.keyFacts.filter((k) => !leadingNumber(k.value))].slice(0, 3);
  const photo = data.hasPhoto && photoUrl ? photoUrl : null;
  const picture = (id: string) => (id && imageUrl ? imageUrl(id) : null);
  const secondPhoto = picture(s.secondPhotoId);
  const topics = data.profile.filter((p) => has(p.text));
  const employers = [...new Set(data.experience.map((e) => e.employer.replace(/\s*\(.*\)\s*$/, '').trim()).filter(has))];

  return (
    <div ref={root} className="ps-root overflow-x-clip">
      {/* ── First screen: the first reference's layout. Portrait centred, the name split across both sides of it. ── */}
      <section className="ps-hero relative overflow-hidden lg:h-[calc(100svh-3.5rem)] lg:min-h-[44rem]">
        {photo && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 hidden lg:block">
            <div className="ps-glow absolute bottom-[6%] left-1/2 h-[70%] w-[36%] -translate-x-1/2" />
            <div className="ps-par-2 absolute bottom-0 left-[34%] h-[96%] w-[40%] -translate-x-1/2 opacity-20 blur-[2px]">
              <img src={photo} alt="" className="ps-in-up h-full w-full object-contain object-bottom" style={v({ '--d': '120ms' })} />
            </div>
          </div>
        )}
        {photo && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 hidden h-[94%] lg:block">
            <img src={photo} alt={`Photograph of ${data.displayName}`} className="ps-in-up ps-par-1 mx-auto h-full w-[46%] object-contain object-bottom" style={v({ '--d': '250ms' })} />
          </div>
        )}

        <h1 className="px-4 pt-8 sm:px-6 lg:absolute lg:inset-x-0 lg:top-[30%] lg:grid lg:grid-cols-2 lg:items-baseline lg:px-0 lg:pt-0">
          <span className="ps-cond ps-name ps-in-left relative z-10 block whitespace-nowrap lg:pr-28 lg:text-right" style={v({ '--d': '150ms' })}>{firstLine}</span>{' '}
          <span className="ps-name-light ps-in-right ps-par-3 relative z-30 hidden whitespace-nowrap text-white mix-blend-difference lg:block lg:pl-28" style={v({ '--d': '300ms' })}>{lastLine}</span>
        </h1>

        {/* Phone: the photo in the middle, the surname over its lower edge. */}
        <div className="relative px-4 sm:px-6 lg:hidden">
          {photo ? (
            <div className="relative h-96">
              <div aria-hidden="true" className="absolute bottom-0 left-[38%] h-full w-full -translate-x-1/2 opacity-20 blur-[2px]"><img src={photo} alt="" className="h-full w-full object-contain object-bottom" /></div>
              <img src={photo} alt={`Photograph of ${data.displayName}`} className="ps-in-up relative h-full w-full object-contain object-bottom" style={v({ '--d': '250ms' })} />
            </div>
          ) : preview ? <div className="mt-8"><Placeholder>professional photograph</Placeholder></div> : null}
          <p aria-hidden="true" className="ps-name-light relative z-30 -mt-16 text-right text-white mix-blend-difference">{lastLine}</p>
        </div>
        {!photo && preview && <div className="mx-auto mt-8 hidden w-96 lg:block"><Placeholder>professional photograph</Placeholder></div>}

        <div className="relative z-30 grid gap-8 px-4 pb-10 pt-8 sm:px-6 lg:absolute lg:inset-x-0 lg:bottom-0 lg:grid-cols-2 lg:px-10 lg:pb-10">
          <div className="ps-in-left max-w-xs space-y-4" style={v({ '--d': '500ms' })}>
            <p className="text-sm font-semibold leading-snug text-[#111]">{has(data.headline) ? data.headline : preview ? <Placeholder>professional headline</Placeholder> : null}</p>
            {renderLink('experience', <span data-magnet className="ps-btn ps-btn-slate ps-magnet">[ My experience <span className="ps-arrow">↗</span> ]</span>, '', false)}
          </div>
          {figures.length > 0 ? (
            <div className="ps-in-right space-y-4 lg:justify-self-end" style={v({ '--d': '600ms' })}>
              {figures.map((k) => <Figure key={k.label} value={k.value} label={k.label} />)}
            </div>
          ) : preview ? <Placeholder>key facts</Placeholder> : null}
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

          {(projects.length > 0 || preview) && (
            <div className="space-y-10">
              <Reveal>
                <p className="ps-label pb-4">[ projects ]</p>
                <h2 className="ps-cond ps-headline">Major projects</h2>
              </Reveal>
              {projects.length === 0 && <Placeholder>major projects, each with a link to its official page</Placeholder>}
              <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {projects.map((p, i) => {
                  const img = picture(p.imageId);
                  const card = (
                    <div className="ps-pcard flex h-full flex-col border border-white/15 bg-[#1F2022]">
                      <div className={`relative aspect-[10/7] overflow-hidden text-[var(--mint)] ${img ? 'ps-photo' : 'ps-blueprint p-6'}`}>
                        {img ? <img src={img} alt={p.title} loading="lazy" className="ps-photo-img h-full w-full object-cover" /> : <ProjectSketch title={p.title} />}
                        <span aria-hidden="true" className="ps-scanline" style={v({ '--d': `${(i % 3) * 700}ms` })} />
                        <span className="ps-label absolute left-4 top-4">[ {p.location || 'project'} ]</span>
                        {has(p.period) && <span className="ps-label absolute right-4 top-4 tabular-nums">{p.period}</span>}
                      </div>
                      <div className="flex flex-1 items-start justify-between gap-4 p-6">
                        <div className="min-w-0">
                          <p className="ps-cond text-xl leading-tight">{p.title}</p>
                          <p className="pt-2 text-xs text-white/55">{[p.role, p.organisation].filter(has).join(' · ')}</p>
                          {preview && p.authorised === false && <p className="pt-2 text-xs text-warn">Hidden on the public site</p>}
                        </div>
                        {has(p.url) && <span className="ps-arrow shrink-0 text-xl text-[var(--mint)]" aria-label="Official page">↗</span>}
                      </div>
                    </div>
                  );
                  return (
                    <Reveal key={p.title} delay={(i % 3) * 120} className={i % 3 === 1 ? 'lg:translate-y-12' : ''}>
                      {has(p.url) ? <a href={p.url} target="_blank" rel="noopener noreferrer" className="block h-full">{card}</a> : card}
                    </Reveal>
                  );
                })}
              </div>
            </div>
          )}

          {topics.length > 0 && (
            <div className="grid gap-10 border-t border-white/15 pt-16 lg:grid-cols-[1fr_2fr]">
              <Reveal>
                <h2 className="ps-cond ps-headline">How I work</h2>
                {secondPhoto && (
                  <div className="ps-second relative mt-10 h-80 lg:h-96">
                    <div aria-hidden="true" className="ps-glow absolute bottom-0 left-1/2 h-3/4 w-3/4 -translate-x-1/2" />
                    <img src={secondPhoto} alt={`Photograph of ${data.displayName}`} loading="lazy" className="ps-par-2 relative h-full w-full object-contain object-bottom" />
                  </div>
                )}
              </Reveal>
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

      {employers.length > 0 && (
        <section aria-label="Employers" className="overflow-hidden border-t border-white/10 bg-[var(--mint)] py-6 text-[#0E0F11]">
          <div className="ps-marquee select-none">
            {[...employers, ...employers, ...employers, ...employers].map((e, i) => (
              <span key={i} className="ps-cond flex items-center whitespace-nowrap px-8 text-2xl">{e}<span aria-hidden="true" className="pl-16">✦</span></span>
            ))}
          </div>
        </section>
      )}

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
