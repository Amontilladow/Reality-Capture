import { useRef, type ReactNode } from 'react';
import type { PersonalSiteData } from './personal-site-data';
import type { RenderLink } from './PersonalSiteView';
import { Placeholder } from '../owner-profile/AboutDeveloperView';
import { leadingNumber, usePersonalSiteMotion } from './personal-site-motion';
import './personal-site.css';

// The personal website's home page (owner's direction, 30 Dec 2026): his own site, not a CV. His full name leads,
// over his photograph; a light first screen with a greeting and three real figures, then a dark editorial grid with
// his statement, his major projects (each linking to the project's own official page) and how he works. Only real,
// published figures are counted up; a fact with no number is shown as written.

const has = (s: string | undefined | null) => !!s && s.trim() !== '';

function Reveal({ children, delay = 0, className = '' }: { children: ReactNode; delay?: number; className?: string }) {
  return <div data-reveal className={`ps-reveal ${className}`} style={{ ['--d' as string]: `${delay}ms` }}>{children}</div>;
}

function Figure({ value, label }: { value: string; label: string }) {
  const n = leadingNumber(value);
  return (
    <div className="min-w-0">
      <p className="ps-figure text-[#111] tabular-nums lg:whitespace-nowrap">
        {n ? <>{n.before}<span data-count={n.n}>{n.n}</span>{n.after}</> : value}
      </p>
      <p className="pt-2 text-xs uppercase tracking-wide text-[#555]">{label}</p>
    </div>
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
  const [first, ...rest] = data.displayName.split(' ');
  const lastLine = rest.pop() ?? '';
  const firstLine = [first, ...rest].join(' ');
  const projects = (preview ? s.portfolio : s.portfolio.filter((p) => p.authorised !== false))
    .filter((p) => preview || has(p.url)).slice(0, 6);
  const figures = [...s.keyFacts.filter((k) => leadingNumber(k.value)), ...s.keyFacts.filter((k) => !leadingNumber(k.value))].slice(0, 3);
  const photo = data.hasPhoto && photoUrl;

  return (
    <div ref={root} className="overflow-x-clip">
      {/* First screen: light, greeting, name over the photo, three figures. */}
      <section className="relative bg-[#ECEAE6] text-[#111]">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 sm:px-6 pb-16 pt-8 lg:min-h-[86vh] lg:grid-cols-[minmax(0,1fr)_26rem] lg:items-end">
          <div className="min-w-0 space-y-6 lg:pb-8">
            <Reveal><p className="ps-hello">Hello, I&apos;m</p></Reveal>
            <h1 className="ps-name ps-hero-name relative z-10 whitespace-nowrap text-white mix-blend-difference">
              <span className="block">{firstLine}</span>{' '}
              <span className="block">{lastLine}</span>
            </h1>
            <Reveal delay={150}>
              <p className="max-w-measure text-xl text-[#222]">{has(data.headline) ? data.headline : preview ? <Placeholder>professional headline</Placeholder> : null}</p>
            </Reveal>
            {figures.length > 0 && (
              <Reveal delay={250}>
                <div className="grid max-w-xl grid-cols-3 gap-6 border-t border-[#CFCBC4] pt-6">
                  {figures.map((k) => <Figure key={k.label} value={k.value} label={k.label} />)}
                </div>
              </Reveal>
            )}
            <Reveal delay={350}>
              <div className="flex flex-wrap gap-4 pt-2">
                {renderLink('experience', <span data-magnet className="ps-magnet inline-flex min-h-12 items-center gap-2 rounded-full bg-[#111] px-6 text-sm font-semibold text-white hover:bg-[#C8182F]">View my experience <span className="ps-arrow">↗</span></span>, '', false)}
                {renderLink('m4os', <span data-magnet className="ps-magnet inline-flex min-h-12 items-center gap-2 rounded-full border border-[#111] px-6 text-sm font-semibold hover:bg-[#111] hover:text-white">M4OS <span className="ps-arrow">↗</span></span>, '', false)}
              </div>
            </Reveal>
          </div>
          <div className="relative lg:self-stretch">
            {photo ? (
              <img src={photoUrl!} alt={`Photograph of ${data.displayName}`} className="ps-hero-photo ps-photo-fade mx-auto h-[28rem] w-full max-w-md object-cover object-top grayscale lg:absolute lg:inset-x-0 lg:bottom-0 lg:h-[92%] lg:max-w-none" />
            ) : preview ? (
              <div className="flex h-72 items-center justify-center rounded-md border-2 border-dashed border-warn/60 text-xs text-warn">Placeholder: professional photograph</div>
            ) : null}
          </div>
        </div>
      </section>

      {/* Dark editorial grid: statement, story, projects. */}
      <section className="ps-grid-bg text-white">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-24 space-y-24">
          <div className="grid gap-10 lg:grid-cols-[1.4fr_1fr] lg:items-start">
            <Reveal>
              <p className="pb-6 text-xs text-white/50">[ about ]</p>
              <h2 className="ps-statement">{has(s.tagline) ? s.tagline : preview ? <Placeholder>tagline</Placeholder> : data.headline}</h2>
            </Reveal>
            <Reveal delay={150}>
              <p className="text-sm leading-relaxed text-white/70 whitespace-pre-line">{s.executiveSummary || data.introduction}</p>
              {has(data.linkedinUrl) && (
                <a href={data.linkedinUrl} target="_blank" rel="noopener noreferrer" data-magnet className="ps-magnet mt-8 inline-flex min-h-12 items-center gap-2 bg-[#CFEFD9] px-6 text-sm font-semibold text-[#111] hover:bg-white">
                  [ LinkedIn <span className="ps-arrow">↗</span> ]
                </a>
              )}
            </Reveal>
          </div>

          {(projects.length > 0 || preview) && (
            <div className="space-y-8">
              <Reveal><h2 className="text-2xl font-semibold">Major projects</h2></Reveal>
              {projects.length === 0 && <Placeholder>major projects, each with a link to its official page</Placeholder>}
              <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {photo && (
                  <Reveal className="hidden lg:block lg:row-span-2">
                    <div className="ps-scan h-full min-h-80 overflow-hidden border border-white/10">
                      <img src={photoUrl!} alt="" className="h-full w-full object-cover object-top grayscale contrast-125" />
                    </div>
                  </Reveal>
                )}
                {projects.map((p, i) => {
                  const body = (
                    <div className="ps-card flex h-full flex-col justify-between gap-6 border border-white/10 bg-[#1c1d1f] p-6">
                      <div className="space-y-2">
                        <p className="text-xs uppercase tracking-wide text-white/50">{[p.location, p.period].filter(has).join(' · ')}</p>
                        <h3 className="text-xl font-semibold leading-snug">{p.title}</h3>
                        {has(p.role) && <p className="text-sm text-white/70">{p.role}{has(p.organisation) ? `, ${p.organisation}` : ''}</p>}
                      </div>
                      {has(p.url) ? <span className="text-sm font-semibold text-[#CFEFD9]">Official page <span className="ps-arrow">↗</span></span>
                        : preview ? <span className="text-xs text-warn">No official link yet</span> : null}
                      {preview && p.authorised === false && <span className="text-xs text-warn">Hidden on the public site</span>}
                    </div>
                  );
                  return (
                    <Reveal key={p.title} delay={(i % 3) * 120} className={i % 3 === 1 ? 'lg:translate-y-12' : ''}>
                      {has(p.url) ? <a href={p.url} target="_blank" rel="noopener noreferrer" className="ps-magnet block h-full">{body}</a> : body}
                    </Reveal>
                  );
                })}
              </div>
            </div>
          )}

          {data.profile.some((p) => preview || has(p.text)) && (
            <div className="grid gap-8 border-t border-white/10 pt-16 lg:grid-cols-[16rem_1fr]">
              <Reveal><h2 className="text-2xl font-semibold">How I work</h2></Reveal>
              <dl className="grid gap-x-12 gap-y-10 sm:grid-cols-2">
                {data.profile.filter((p) => preview || has(p.text)).map((p, i) => (
                  <Reveal key={p.topic} delay={(i % 2) * 120}>
                    <dt className="pb-2 text-sm font-semibold">{p.topic}</dt>
                    <dd className="text-sm leading-relaxed text-white/70">{has(p.text) ? p.text : <Placeholder>{`your own words on ${p.topic.toLowerCase()}`}</Placeholder>}</dd>
                  </Reveal>
                ))}
              </dl>
            </div>
          )}
        </div>
      </section>

      {/* M4OS: a moving word, the product in one line, and the two ways in. */}
      <section className="overflow-hidden border-t border-white/10 bg-[#0d0e10] py-16 text-white">
        <div aria-hidden="true" className="ps-marquee select-none">
          {Array.from({ length: 6 }, (_, i) => <span key={i} className="ps-marquee-text pr-16">M4OS</span>)}
        </div>
        <div className="mx-auto grid max-w-6xl gap-8 px-4 sm:px-6 pt-8 lg:grid-cols-[1.4fr_1fr] lg:items-end">
          <Reveal><p className="max-w-measure text-xl text-white/80">{data.productVision}</p></Reveal>
          <Reveal delay={150}>
            <div className="flex flex-wrap gap-4 lg:justify-end">
              {renderLink('m4os', <span data-magnet className="ps-magnet inline-flex min-h-12 items-center gap-2 rounded-full bg-white px-6 text-sm font-semibold text-[#111] hover:bg-[#CFEFD9]">The M4OS story <span className="ps-arrow">↗</span></span>, '', false)}
            </div>
          </Reveal>
        </div>
      </section>
    </div>
  );
}
