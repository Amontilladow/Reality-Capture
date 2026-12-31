import type { CSSProperties, ReactNode } from 'react';
import type { PersonalSiteData } from './personal-site-data';
import type { RenderLink } from './PersonalSiteView';
import { Placeholder } from '../owner-profile/AboutDeveloperView';
import { leadingNumber } from './personal-site-motion';
import { ProjectSketch } from './ProjectSketch';
import './personal-site.css';

// The personal website's home page (owner's brief and two reference designs, 31 Dec 2026). A light hero with the
// name split around the portrait (condensed bold on one side, light capitals on the other), the figures with mint
// bars, then dark grid panels with bracketed labels and monochrome project cards. Every text block and every picture
// has its own grid cell, so nothing is cut off or covered at any width (owner's rule, 30 Dec 2026). Only facts the
// owner published are shown; nothing here adds a claim of its own.

const has = (s: string | undefined | null) => !!s && s.trim() !== '';
/** The owner's handwritten signature (his own file, 31 Dec 2026), a personal mark kept apart from the MOE logo. The
 *  owner's preview inside M4OS loads it from the live site, where the file is served. */
export const signatureUrl = (tone: 'ivory' | 'ink', preview: boolean) => `${preview ? 'https://moe.m4os.com' : ''}/brand/signature-${tone}.webp`;
const v = (vars: Record<string, string>) => vars as CSSProperties;

export function Reveal({ children, delay = 0, className = '', as: Tag = 'div' }: { children: ReactNode; delay?: number; className?: string; as?: 'div' | 'li' | 'section' }) {
  return <Tag data-reveal="" className={className} style={v({ '--d': `${delay}ms` })}>{children}</Tag>;
}

export function Bracket({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <p className={`ps-bracket ${className}`}>{children}</p>;
}

function Figure({ value, label }: { value: string; label: string }) {
  const n = leadingNumber(value);
  return (
    <div className="min-w-0">
      <p className="ps-figure">
        <span className="sr-only">{value}</span>
        <span aria-hidden="true">{n ? <>{n.before}<span data-count={n.n}>{n.n}</span>{n.after}</> : value}</span>
      </p>
      <span className="ps-figure-bar" aria-hidden="true" />
      <p className="ps-label pt-4 leading-snug">{label}</p>
    </div>
  );
}

/** A project card: monochrome picture (or a line drawing), uppercase caption with a dot, role and client. */
export function ProjectCard({ p, img, preview, numbered, index }: {
  p: PersonalSiteData['personalSite']['portfolio'][number];
  img: string | null;
  preview: boolean;
  numbered?: boolean;
  index: number;
}) {
  const inner = (
    <article className="ps-card">
      <div className="ps-media">
        {img ? <img src={img} alt={p.title} loading="lazy" decoding="async" /> : <div className="ps-sketch h-full w-full p-8"><ProjectSketch title={p.title} /></div>}
      </div>
      <div className="space-y-2 pt-4">
        <div className="flex items-start justify-between gap-4">
          <h3 className="ps-caption">{numbered && <span className="ps-index pr-4 align-middle">{String(index + 1).padStart(2, '0')}</span>}{p.title}</h3>
          <span aria-hidden="true" className={`pt-2 text-sm ${has(p.url) ? 'ps-arrow-up' : ''}`}>{has(p.url) ? '↗' : '•'}</span>
        </div>
        {(has(p.role) || has(p.organisation)) && <p className="ps-small">{[p.role, p.organisation].filter(has).join(' · ')}</p>}
        {has(p.location) && <p className="ps-small ps-muted">{p.location}</p>}
        {preview && p.authorised === false && <p className="text-xs text-warn">Hidden on the public site</p>}
      </div>
    </article>
  );
  return has(p.url) ? <a href={p.url} target="_blank" rel="noopener noreferrer" className="block" aria-label={`${p.title} (opens the project's page)`}>{inner}</a> : inner;
}

export function PersonalSiteHome({ data, preview, renderLink, photoUrl, imageUrl }: {
  data: PersonalSiteData;
  preview: boolean;
  renderLink: RenderLink;
  photoUrl?: string | null;
  imageUrl?: (id: string) => string | null;
}) {
  const s = data.personalSite;
  const words = data.displayName.trim().split(/\s+/);
  const lastName = words.length > 1 ? words.pop()! : '';
  const firstNames = words.join(' ');
  const projects = (preview ? s.portfolio : s.portfolio.filter((p) => p.authorised !== false)).slice(0, 12);
  const figures = [...s.keyFacts.filter((k) => leadingNumber(k.value)), ...s.keyFacts.filter((k) => !leadingNumber(k.value))].slice(0, 3);
  const photo = data.hasPhoto && photoUrl ? photoUrl : null;
  const picture = (id: string) => (id && imageUrl ? imageUrl(id) : null);
  const secondPhoto = picture(s.secondPhotoId);
  const topics = data.profile.filter((p) => has(p.text));
  const employers = [...new Set(data.experience.map((e) => e.employer.replace(/\s*\(.*\)\s*$/, '').trim()).filter(has))];
  const current = data.experience.find((e) => e.current);
  const place = (current?.location || s.location || '').replace(/\s*\(.*\)\s*$/, '');
  const rail = [data.position, place].filter(has).join(' · ');
  const summary = s.executiveSummary || data.introduction;

  return (
    <div>
      {/* ── Hero: light panel, the name either side of the portrait ── */}
      <section className="ps-panel ps-panel-top ps-light" aria-label="Introduction">
        <div className="ps-wrap relative pb-10 pt-8 lg:pb-14 lg:pt-12">
          {has(rail) && (
            <div aria-hidden="true" className="absolute inset-y-10 left-[calc(var(--gutter)/2-0.4rem)] hidden flex-col items-center gap-6 xl:flex">
              <span className="ps-rail">{rail}</span>
              <span className="w-px flex-1 bg-[color:var(--line-strong)]" />
              <span className="ps-rail">© {new Date().getFullYear()}</span>
            </div>
          )}
          <div className="grid items-center gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)_minmax(0,1fr)] lg:gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)_minmax(0,1fr)]">
            <h1 className="ps-namecol ps-fade lg:col-start-1 lg:row-start-1 lg:text-right">
              <span className="ps-display ps-name block">{firstNames}</span>
              {lastName && ' '}
              {lastName && <span className="ps-thin ps-name block lg:sr-only">{lastName}</span>}
            </h1>
            <div aria-hidden="true" className="ps-namecol ps-fade hidden lg:col-start-3 lg:row-start-1 lg:block" style={v({ '--d': '80ms' })}><p className="ps-thin ps-name">{lastName}</p></div>
            <div className="ps-fade lg:col-start-2 lg:row-start-1" style={v({ '--d': '160ms' })}>
              {photo ? (
                <div className="ps-portrait">
                  <span className="ps-portrait-glow" aria-hidden="true" />
                  <span className="ps-portrait-frame" aria-hidden="true" />
                  <img src={photo} alt="" aria-hidden="true" className="ps-portrait-echo" />
                  <img src={photo} alt={`Portrait of ${data.displayName}`} className="ps-mono" fetchPriority="high" />
                </div>
              ) : preview ? <Placeholder>professional photograph</Placeholder> : null}
            </div>
          </div>
          <div className="ps-rule mt-2 grid gap-10 pt-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:items-end lg:gap-16">
            <div className="ps-fade space-y-6" style={v({ '--d': '260ms' })}>
              {has(data.position) && <Bracket>{data.position}</Bracket>}
              <p className="ps-lead ps-measure">{has(data.headline) ? data.headline : preview ? <Placeholder>professional headline</Placeholder> : null}</p>
              <div className="flex flex-wrap items-center gap-4">
                {renderLink('contact', <span className="ps-btn">Contact</span>, '', false)}
                {renderLink('experience', <span className="ps-btn ps-btn-line">Experience</span>, '', false)}
              </div>
            </div>
            {figures.length > 0 ? (
              <div className="ps-fade grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3 sm:gap-x-10" style={v({ '--d': '340ms' })}>
                {figures.map((k) => <Figure key={k.label} value={k.value} label={k.label} />)}
              </div>
            ) : preview ? <Placeholder>key facts</Placeholder> : null}
          </div>
        </div>
      </section>

      {/* ── Profile and projects: dark grid panel ── */}
      <section className="ps-panel ps-dark ps-grid-bg" aria-labelledby="ps-profile">
        <div className="ps-wrap ps-pad space-y-20 lg:space-y-28">
          <div className="grid gap-10 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:gap-16">
            <Reveal>
              <Bracket className="pb-6">profile</Bracket>
              <h2 id="ps-profile" className="ps-h2">{has(s.tagline) ? s.tagline : preview ? <Placeholder>tagline</Placeholder> : data.headline}</h2>
            </Reveal>
            <Reveal delay={100} className="space-y-8 lg:pt-12">
              {summary ? <p className="ps-small whitespace-pre-line">{summary}</p> : preview ? <Placeholder>executive summary</Placeholder> : null}
              <img src={signatureUrl('ivory', preview)} alt="" aria-hidden="true" loading="lazy" decoding="async" width={1200} height={339} className="ps-signature-hand" />
              {renderLink('experience', <span className="ps-btn ps-btn-mint">Experience</span>, '', false)}
            </Reveal>
          </div>

          {(projects.length > 0 || preview) && (
            <div className="space-y-12">
              <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:items-end lg:gap-16">
                <Reveal>
                  <Bracket className="pb-6">projects</Bracket>
                  <h2 className="ps-h2">Major projects</h2>
                </Reveal>
                <Reveal delay={100}>
                  <p className="ps-small">A selection of the projects I have worked on.</p>
                </Reveal>
              </div>
              {projects.length === 0 && <Placeholder>major projects, each with a link to its official page</Placeholder>}
              <ul className="ps-projects">
                {projects.map((p, i) => (
                  <Reveal as="li" key={p.title} delay={(i % 4) * 70} className={i >= 6 ? 'is-extra' : ''}>
                    <ProjectCard p={p} img={picture(p.imageId)} preview={preview} index={i} />
                  </Reveal>
                ))}
              </ul>
              {projects.length > 0 && <div>{renderLink('portfolio', <span className="ps-btn ps-btn-mint">All projects</span>, '', false)}</div>}
            </div>
          )}
        </div>
      </section>

      {/* ── How I work: light panel ── */}
      {topics.length > 0 && (
        <section className="ps-panel ps-light" aria-labelledby="ps-approach">
          <div className={`ps-wrap ps-pad grid gap-12 ${secondPhoto ? 'lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:gap-16' : ''}`}>
            {secondPhoto && (
              <Reveal className="hidden lg:block">
                <div className="ps-portrait sticky top-24">
                  <span className="ps-portrait-frame" aria-hidden="true" />
                  <img src={secondPhoto} alt={`${data.displayName} at work`} loading="lazy" className="ps-mono" />
                </div>
              </Reveal>
            )}
            <div className="space-y-10">
              <Reveal>
                <Bracket className="pb-6">approach</Bracket>
                <h2 id="ps-approach" className="ps-h2">How I work</h2>
              </Reveal>
              <dl className="ps-cells">
                {topics.map((p, i) => (
                  <Reveal key={p.topic} delay={(i % 2) * 80}>
                    <dt className="flex items-baseline gap-4 pb-4"><span className="ps-index">{String(i + 1).padStart(2, '0')}</span><span className="ps-h3">{p.topic}</span></dt>
                    <dd className="ps-small">{p.text}</dd>
                  </Reveal>
                ))}
              </dl>
            </div>
          </div>
        </section>
      )}

      {/* ── Worked with and M4OS: near-black panel ── */}
      <section className="ps-panel ps-black ps-grid-bg" aria-labelledby="ps-m4os">
        <div className="ps-wrap ps-pad space-y-20 lg:space-y-28">
          {employers.length > 0 && (
            <Reveal>
              <Bracket className="pb-6">worked with</Bracket>
              <ul className="flex flex-wrap gap-x-6 gap-y-2" aria-label="Companies I have worked with">
                {employers.map((e, i) => (
                  <li key={e} className="ps-display text-[clamp(1.6rem,3.4vw,3rem)] leading-tight">
                    {e}{i < employers.length - 1 && <span aria-hidden="true" className="pl-6 text-[color:var(--muted)]">/</span>}
                  </li>
                ))}
              </ul>
            </Reveal>
          )}
          <div className="ps-rule grid gap-10 pt-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16">
            <Reveal>
              <Bracket className="pb-6">a project of mine</Bracket>
              <h2 id="ps-m4os" className="ps-display ps-title">M4OS</h2>
            </Reveal>
            <Reveal delay={100} className="space-y-8 lg:pt-10">
              <p className="ps-lead">{has(data.productVision) ? data.productVision : preview ? <Placeholder>the vision for M4OS, in your words</Placeholder> : null}</p>
              {s.m4osDelivered.length > 0 && (
                <ul className="ps-list">
                  {s.m4osDelivered.slice(0, 4).map((m, i) => (
                    <li key={m.title} className="flex items-baseline gap-4"><span className="ps-index">{String(i + 1).padStart(2, '0')}</span><span className="ps-caption">{m.title}</span></li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap gap-4">
                {renderLink('m4os', <span className="ps-btn ps-btn-mint">The M4OS story</span>, '', false)}
                {has(data.productUrl) && <a href={data.productUrl} rel="noopener" className="ps-btn ps-btn-line">m4os.com <span aria-hidden="true" className="ps-arrow-up">↗</span></a>}
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      {/* ── Contact: light panel ── */}
      <section className="ps-panel ps-light" aria-labelledby="ps-contact">
        <div className="ps-wrap ps-pad grid gap-10 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:items-end lg:gap-16">
          <Reveal>
            <Bracket className="pb-6">contact</Bracket>
            <h2 id="ps-contact" className="ps-title"><span className="ps-display block">Get in</span>{' '}<span className="ps-thin block">touch</span></h2>
          </Reveal>
          <Reveal delay={100} className="space-y-8">
            <p className="ps-lead">Send me a message and I will reply by email.</p>
            <div className="flex flex-wrap gap-4">
              {renderLink('contact', <span className="ps-btn">Send a message</span>, '', false)}
              {has(data.linkedinUrl) && <a href={data.linkedinUrl} target="_blank" rel="noopener noreferrer" className="ps-btn ps-btn-line">LinkedIn <span aria-hidden="true" className="ps-arrow-up">↗</span></a>}
            </div>
          </Reveal>
        </div>
      </section>
    </div>
  );
}
