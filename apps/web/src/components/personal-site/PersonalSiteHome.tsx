import { useRef, type CSSProperties, type ReactNode } from 'react';
import type { PersonalSiteData } from './personal-site-data';
import type { RenderLink } from './PersonalSiteView';
import { Placeholder } from '../owner-profile/AboutDeveloperView';
import { leadingNumber, usePersonalSiteMotion } from './personal-site-motion';
import { M4OS_SIGN_IN_URL } from './personal-site-links';
import { ProjectSketch } from './ProjectSketch';
import './personal-site.css';

// The personal website's home page. A calm, senior portfolio (owner's feedback, 30 Dec 2026: no moving company band,
// no flashing M4OS band, and no text that runs into a picture or is cut off). Every block sits in its own grid cell,
// so text and images never share space at any width; the name wraps and scales with the screen instead of clipping.
// Motion is a short fade on scroll and a slow zoom on project pictures when pointed at, nothing that loops.

const has = (s: string | undefined | null) => !!s && s.trim() !== '';
const v = (vars: Record<string, string>) => vars as CSSProperties;

function Reveal({ children, delay = 0, className = '' }: { children: ReactNode; delay?: number; className?: string }) {
  return <div data-reveal className={`ps-reveal ${className}`} style={v({ '--d': `${delay}ms` })}>{children}</div>;
}

function Label({ children }: { children: ReactNode }) {
  return <p className="ps-label pb-4">{children}</p>;
}

function Figure({ value, label }: { value: string; label: string }) {
  const n = leadingNumber(value);
  return (
    <div className="min-w-0">
      <p className="ps-figure tabular-nums">
        {n ? <>{n.before}<span data-count={n.n}>{n.n}</span>{n.after}</> : value}
      </p>
      <p className="pt-2 text-sm leading-snug text-[color:var(--muted)]">{label}</p>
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
  const lastName = words.length > 1 ? words.pop()! : '';
  const firstNames = words.join(' ');
  const projects = (preview ? s.portfolio : s.portfolio.filter((p) => p.authorised !== false)).slice(0, 12);
  const figures = [...s.keyFacts.filter((k) => leadingNumber(k.value)), ...s.keyFacts.filter((k) => !leadingNumber(k.value))].slice(0, 3);
  const photo = data.hasPhoto && photoUrl ? photoUrl : null;
  const picture = (id: string) => (id && imageUrl ? imageUrl(id) : null);
  const secondPhoto = picture(s.secondPhotoId);
  const topics = data.profile.filter((p) => has(p.text));
  const employers = [...new Set(data.experience.map((e) => e.employer.replace(/\s*\(.*\)\s*$/, '').trim()).filter(has))];
  const eyebrow = [data.position, data.experience.find((e) => e.current)?.location?.replace(/\s*\(.*\)\s*$/, '')].filter(has).join(' · ');

  return (
    <div ref={root} className="ps-root">
      {/* ── First screen: the name either side of the portrait, each in its own column, never over the picture ── */}
      <section className="ps-hero">
        <div className="mx-auto max-w-7xl px-4 pt-12 sm:px-8 lg:pt-16">
          {has(eyebrow) && <p className="ps-label ps-fade max-w-none pb-6 lg:text-center">{eyebrow}</p>}
          <div className="grid items-end gap-8 lg:grid-cols-[1fr_minmax(0,22rem)_1fr] xl:grid-cols-[1fr_minmax(0,26rem)_1fr]">
            <h1 className="ps-name ps-fade lg:col-start-1 lg:row-start-1 lg:self-center lg:text-right">
              {firstNames}{lastName && <>{' '}<span className="lg:sr-only">{lastName}</span></>}
            </h1>
            <p aria-hidden="true" className="ps-name ps-fade hidden lg:col-start-3 lg:row-start-1 lg:block lg:self-center">{lastName}</p>
            <div className="ps-fade lg:col-start-2 lg:row-start-1" style={v({ '--d': '120ms' })}>
              {photo ? (
                <div className="ps-portrait">
                  <img src={photo} alt={`Photograph of ${data.displayName}`} className="h-full w-full object-contain object-bottom" />
                </div>
              ) : preview ? <Placeholder>professional photograph</Placeholder> : null}
            </div>
          </div>
        </div>
        <div className="border-t border-[color:var(--line)]">
          <div className="mx-auto grid max-w-7xl gap-10 px-4 py-10 sm:px-8 lg:grid-cols-[1fr_1.4fr] lg:items-start">
            <div className="ps-fade space-y-6" style={v({ '--d': '240ms' })}>
              <p className="max-w-measure text-lg leading-relaxed">{has(data.headline) ? data.headline : preview ? <Placeholder>professional headline</Placeholder> : null}</p>
              <div className="flex flex-wrap gap-4">
                {renderLink('experience', <span className="ps-btn">My experience</span>, '', false)}
                {has(data.linkedinUrl) && <a href={data.linkedinUrl} target="_blank" rel="noopener noreferrer" className="ps-btn ps-btn-quiet">LinkedIn</a>}
              </div>
            </div>
            {figures.length > 0 ? (
              <div className="ps-fade grid grid-cols-1 gap-8 sm:grid-cols-3" style={v({ '--d': '320ms' })}>
                {figures.map((k) => <Figure key={k.label} value={k.value} label={k.label} />)}
              </div>
            ) : preview ? <Placeholder>key facts</Placeholder> : null}
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-7xl space-y-24 px-4 py-24 sm:px-8">
        {/* ── About ── */}
        <section className="grid gap-8 lg:grid-cols-[1fr_1.4fr]">
          <Reveal>
            <Label>About</Label>
            <h2 className="ps-h2">{has(s.tagline) ? s.tagline : preview ? <Placeholder>tagline</Placeholder> : data.headline}</h2>
          </Reveal>
          <Reveal delay={100}>
            <p className="max-w-measure whitespace-pre-line text-base leading-relaxed text-[color:var(--body)] lg:pt-10">{s.executiveSummary || data.introduction || (preview ? <Placeholder>executive summary</Placeholder> : null)}</p>
          </Reveal>
        </section>

        {/* ── Major projects ── */}
        {(projects.length > 0 || preview) && (
          <section className="space-y-10">
            <Reveal>
              <Label>Selected work</Label>
              <h2 className="ps-h2">Major projects</h2>
            </Reveal>
            {projects.length === 0 && <Placeholder>major projects, each with a link to its official page</Placeholder>}
            <ul className="grid gap-x-8 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
              {projects.map((p, i) => {
                const img = picture(p.imageId);
                const card = (
                  <article className="ps-card">
                    <div className="ps-card-media">
                      {img ? <img src={img} alt={p.title} loading="lazy" className="h-full w-full object-cover" /> : <div className="ps-blueprint h-full w-full p-8"><ProjectSketch title={p.title} /></div>}
                    </div>
                    <div className="space-y-2 pt-4">
                      <h3 className="text-lg font-semibold leading-snug">
                        {p.title}{has(p.url) && <span aria-hidden="true" className="ps-arrow pl-2 text-[color:var(--accent)]">↗</span>}
                      </h3>
                      {(has(p.role) || has(p.organisation)) && <p className="text-sm text-[color:var(--body)]">{[p.role, p.organisation].filter(has).join(' · ')}</p>}
                      {(has(p.location) || has(p.period)) && <p className="text-sm text-[color:var(--muted)] tabular-nums">{[p.location, p.period].filter(has).join(' · ')}</p>}
                      {preview && p.authorised === false && <p className="text-xs text-warn">Hidden on the public site</p>}
                    </div>
                  </article>
                );
                return (
                  <li key={p.title}>
                    <Reveal delay={(i % 3) * 80} className="h-full">
                      {has(p.url) ? <a href={p.url} target="_blank" rel="noopener noreferrer" className="ps-card-link block h-full">{card}</a> : card}
                    </Reveal>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        {/* ── How I work ── */}
        {topics.length > 0 && (
          <section className={`grid gap-10 border-t border-[color:var(--line)] pt-16 ${secondPhoto ? 'lg:grid-cols-[minmax(0,22rem)_1fr]' : ''}`}>
            {secondPhoto && (
              <Reveal className="ps-second">
                <img src={secondPhoto} alt={`Photograph of ${data.displayName}`} loading="lazy" className="h-full w-full object-contain object-bottom" />
              </Reveal>
            )}
            <div className="space-y-10">
              <Reveal>
                <Label>Approach</Label>
                <h2 className="ps-h2">How I work</h2>
              </Reveal>
              <dl className="grid gap-x-12 gap-y-8 sm:grid-cols-2">
                {topics.map((p, i) => (
                  <Reveal key={p.topic} delay={(i % 2) * 80}>
                    <dt className="pb-2 text-base font-semibold">{p.topic}</dt>
                    <dd className="text-sm leading-relaxed text-[color:var(--body)]">{p.text}</dd>
                  </Reveal>
                ))}
              </dl>
            </div>
          </section>
        )}

        {/* ── Worked with: a still, quiet line ── */}
        {employers.length > 0 && (
          <section aria-label="Worked with" className="border-t border-[color:var(--line)] pt-10">
            <Reveal>
              <Label>Worked with</Label>
              <ul className="flex max-w-5xl flex-wrap gap-x-8 gap-y-2 text-base leading-relaxed text-[color:var(--body)]">
                {employers.map((e) => <li key={e}>{e}</li>)}
              </ul>
            </Reveal>
          </section>
        )}

        {/* ── M4OS: one quiet line and its links ── */}
        <section className="grid gap-8 border-t border-[color:var(--line)] pt-10 lg:grid-cols-[1fr_auto] lg:items-end">
          <Reveal>
            <Label>M4OS</Label>
            <p className="max-w-measure text-lg leading-relaxed">{has(data.productVision) ? data.productVision : preview ? <Placeholder>the vision for M4OS, in your words</Placeholder> : null}</p>
          </Reveal>
          <Reveal delay={100}>
            <div className="flex flex-wrap gap-4">
              {renderLink('m4os', <span className="ps-btn ps-btn-quiet">The M4OS story</span>, '', false)}
              <a href={M4OS_SIGN_IN_URL} className="ps-btn">Enter M4OS</a>
            </div>
          </Reveal>
        </section>
      </div>
    </div>
  );
}
