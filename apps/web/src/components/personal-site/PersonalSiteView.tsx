import type { ReactNode } from 'react';
import { Placeholder } from '../owner-profile/AboutDeveloperView';
import { PERSONAL_SITE_PAGES, type PersonalSiteData, type PersonalSitePage } from './personal-site-data';

// The personal website at moe.m4os.com (owner's spec, 27 Dec 2026), shared by the public site and the owner's
// preview in Future updates.
//
// mode 'preview' (owner only): every empty field shows as a dashed placeholder, and portfolio items the owner has
// not authorised are shown with a "hidden on the public site" mark. mode 'public': empty fields and sections are
// left out and nothing can show a placeholder. This component has no edit or owner control of any kind. Its one way
// into M4OS is the footer link to the ordinary M4OS sign-in page (owner's word, 30 Dec 2026: he enters M4OS from
// moe.m4os.com too). Signing in happens on www.m4os.com with the same account, so no owner area is reachable here and
// owner and super admin rights stay server-verified.

/** The ordinary M4OS sign-in page: the only way from the personal site into M4OS. */
export const M4OS_SIGN_IN_URL = 'https://www.m4os.com/login';

export type PersonalSiteMode = 'preview' | 'public';
export type RenderLink = (page: PersonalSitePage, children: ReactNode, className: string, current: boolean) => ReactNode;

const has = (s: string | undefined | null) => !!s && s.trim() !== '';
const year = new Date().getFullYear();

function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blueprint">{children}</p>;
}

function PageHeading({ eyebrow, title, intro }: { eyebrow: string; title: string; intro?: ReactNode }) {
  return (
    <header className="space-y-4 pb-2">
      <Eyebrow>{eyebrow}</Eyebrow>
      <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink-100">{title}</h1>
      {intro && <div className="text-base text-ink-300 max-w-measure">{intro}</div>}
    </header>
  );
}

function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-ink-100/10 bg-base-900/70 p-6 ${className}`}>{children}</div>;
}

function Bullets({ items }: { items: string[] }) {
  return <ul className="list-disc pl-6 space-y-2 text-sm text-ink-300">{items.map((x) => <li key={x}>{x}</li>)}</ul>;
}

function Chips({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-wrap gap-2">
      {items.map((x) => <li key={x} className="rounded-md border border-ink-100/10 bg-base-800 px-4 py-2 text-sm text-ink-100">{x}</li>)}
    </ul>
  );
}

export function PersonalSiteView({
  data, mode, page, renderLink, photoUrl, cvUrl,
}: {
  data: PersonalSiteData;
  mode: PersonalSiteMode;
  page: PersonalSitePage;
  renderLink: RenderLink;
  photoUrl?: string | null;
  cvUrl?: string | null;
}) {
  const preview = mode === 'preview';
  const s = data.personalSite;
  const text = (value: string, label: string) => (has(value) ? value : preview ? <Placeholder>{label}</Placeholder> : null);
  const listOr = (list: string[], label: string) =>
    list.length > 0 ? <Bullets items={list} /> : preview ? <Placeholder>{label}</Placeholder> : null;
  const portfolio = preview ? s.portfolio : s.portfolio.filter((p) => p.authorised !== false);
  const hasContact = has(data.contactEmail) || has(data.linkedinUrl) || has(data.contactLinkUrl);
  const navItems = PERSONAL_SITE_PAGES.filter((p) =>
    preview || p.key === 'home' || p.key === 'experience' || p.key === 'm4os'
    || (p.key === 'expertise' && (s.expertiseGroups.length > 0 || data.expertise.length > 0))
    || (p.key === 'portfolio' && portfolio.length > 0)
    || (p.key === 'contact' && (hasContact || data.hasCv)));

  const cvButton = data.hasCv && cvUrl
    ? <a href={cvUrl} className="btn-primary" rel="noopener" download>Download CV (PDF)</a>
    : data.hasCv && preview
      ? <span className="btn-primary" aria-disabled="true">Download CV (PDF)</span>
      : preview ? <span className="btn-secondary opacity-70" aria-disabled="true">Download CV (no CV uploaded yet)</span> : null;

  const body = (() => {
    switch (page) {
      case 'experience':
        return (
          <div className="space-y-8">
            <PageHeading eyebrow="Professional experience" title="Career" intro="Roles in reverse chronological order." />
            {data.experience.length === 0 && preview && <Placeholder>employers, positions, dates and responsibilities</Placeholder>}
            <ol className="relative space-y-6 border-l border-ink-100/10 pl-6 sm:pl-8">
              {data.experience.map((e, i) => (
                <li key={`${e.employer}-${i}`} className="relative">
                  <span aria-hidden="true" className={`absolute -left-[1.85rem] sm:-left-[2.35rem] top-2 h-3 w-3 rounded-full border-2 border-base-950 ${e.current ? 'bg-ok' : 'bg-blueprint'}`} />
                  <Card>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h2 className="text-lg font-semibold text-ink-100">{text(e.position, 'position')}</h2>
                      <p className="text-sm text-ink-500 tabular-nums">
                        {text(e.startDate, 'start date')}{' – '}{e.current ? 'Present' : text(e.endDate, 'end date')}
                      </p>
                    </div>
                    <p className="text-sm font-medium text-ink-300">{text(e.employer, 'employer')}{has(e.location) && <span className="text-ink-500"> · {e.location}</span>}</p>
                    {e.responsibilities.length > 0
                      ? <div className="pt-4"><Bullets items={e.responsibilities} /></div>
                      : preview ? <div className="pt-4"><Placeholder>responsibilities in this role</Placeholder></div> : null}
                    {e.achievements.length > 0 && (
                      <div className="pt-4 space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Key achievements</p>
                        <Bullets items={e.achievements} />
                      </div>
                    )}
                  </Card>
                </li>
              ))}
            </ol>
            <div className="grid gap-4 sm:grid-cols-2">
              <Card><h2 className="text-base font-semibold text-ink-100 pb-4">Education</h2>{listOr(s.education, 'degree, university and years')}</Card>
              <Card><h2 className="text-base font-semibold text-ink-100 pb-4">Professional memberships</h2>{listOr(s.memberships, 'memberships')}</Card>
              <Card className="sm:col-span-2"><h2 className="text-base font-semibold text-ink-100 pb-4">Training</h2>{listOr(s.training, 'courses and certificates')}</Card>
            </div>
          </div>
        );
      case 'expertise':
        return (
          <div className="space-y-8">
            <PageHeading eyebrow="Expertise" title="What I bring" />
            {s.expertiseGroups.length > 0 ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {s.expertiseGroups.map((g) => (
                  <Card key={g.title}><h2 className="text-base font-semibold text-ink-100 pb-4">{g.title}</h2><Bullets items={g.items} /></Card>
                ))}
              </div>
            ) : data.expertise.length > 0 ? <Chips items={data.expertise} /> : preview ? <Placeholder>areas of expertise</Placeholder> : null}
            {(s.tools.length > 0 || s.languages.length > 0) && (
              <div className="grid gap-4 sm:grid-cols-2">
                {s.tools.length > 0 && <Card><h2 className="text-base font-semibold text-ink-100 pb-4">Software</h2><Chips items={s.tools} /></Card>}
                {s.languages.length > 0 && <Card><h2 className="text-base font-semibold text-ink-100 pb-4">Languages</h2><Chips items={s.languages} /></Card>}
              </div>
            )}
          </div>
        );
      case 'm4os':
        return (
          <div className="space-y-8">
            <PageHeading
              eyebrow="M4OS"
              title="My product and development journey"
              intro="M4OS is a construction-focused engineering operations platform. I design and build it."
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Card><h2 className="text-base font-semibold text-ink-100 pb-2">Product vision</h2><p className="text-sm text-ink-300 whitespace-pre-line">{text(data.productVision, 'the vision for M4OS, in your words')}</p></Card>
              <Card><h2 className="text-base font-semibold text-ink-100 pb-2">Why I built it</h2><p className="text-sm text-ink-300 whitespace-pre-line">{text(data.productMotivation, 'the motivation behind M4OS, in your words')}</p></Card>
            </div>
            <section aria-labelledby="m4os-delivered" className="space-y-4">
              <div className="flex items-center gap-2">
                <h2 id="m4os-delivered" className="text-xl font-semibold text-ink-100">Built and in use</h2>
                <span className="rounded border border-ok/40 bg-ok/10 px-2 py-0 text-xs font-semibold text-ok">Delivered</span>
              </div>
              {s.m4osDelivered.length === 0 && preview && <Placeholder>capabilities you have delivered</Placeholder>}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {s.m4osDelivered.map((m) => <Card key={m.title}><h3 className="text-sm font-semibold text-ink-100 pb-2">{m.title}</h3><p className="text-sm text-ink-300">{m.text}</p></Card>)}
              </div>
            </section>
            {(preview || s.m4osPlanned.length > 0) && (
              <section aria-labelledby="m4os-planned" className="space-y-4">
                <div className="flex items-center gap-2">
                  <h2 id="m4os-planned" className="text-xl font-semibold text-ink-100">Planned</h2>
                  <span className="rounded border border-warn/40 bg-warn/10 px-2 py-0 text-xs font-semibold text-warn">Not yet available</span>
                </div>
                {s.m4osPlanned.length === 0 && preview && <Placeholder>planned capabilities you are happy to mention publicly</Placeholder>}
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {s.m4osPlanned.map((m) => <Card key={m.title}><h3 className="text-sm font-semibold text-ink-100 pb-2">{m.title}</h3><p className="text-sm text-ink-300">{m.text}</p></Card>)}
                </div>
              </section>
            )}
            {(preview || has(s.m4osArchitecture)) && (
              <Card><h2 className="text-base font-semibold text-ink-100 pb-2">Platform architecture</h2><p className="text-sm text-ink-300 whitespace-pre-line">{text(s.m4osArchitecture, 'architecture summary')}</p></Card>
            )}
            {has(data.productUrl) && <a href={data.productUrl} className="btn-secondary" rel="noopener">Visit the M4OS website</a>}
          </div>
        );
      case 'portfolio':
        return (
          <div className="space-y-8">
            <PageHeading eyebrow="Portfolio" title="Selected work" />
            {preview && <p className="text-sm text-ink-500">Owner preview: items marked “Hidden on the public site” stay private until you tick that you are authorised to publish them.</p>}
            {portfolio.length === 0 && preview && <Placeholder>projects, technical achievements and product initiatives</Placeholder>}
            <div className="grid gap-4 sm:grid-cols-2">
              {portfolio.map((p) => (
                <Card key={p.title}>
                  <div className="flex flex-wrap items-center gap-2 pb-2">
                    {has(p.kind) && <span className="rounded border border-blueprint/40 bg-blueprint/10 px-2 py-0 text-xs font-semibold text-blueprint">{p.kind}</span>}
                    {preview && p.authorised === false && <span className="rounded border border-warn/50 bg-warn/10 px-2 py-0 text-xs font-semibold text-warn">Hidden on the public site</span>}
                  </div>
                  <h2 className="text-base font-semibold text-ink-100">{p.title}</h2>
                  <p className="text-xs text-ink-500 pb-2">{[p.organisation, p.location, p.period].filter(has).join(' · ')}</p>
                  {has(p.role) && <p className="text-sm font-medium text-ink-300">{p.role}</p>}
                  {has(p.summary) && <p className="text-sm text-ink-300 pt-2">{p.summary}</p>}
                </Card>
              ))}
            </div>
          </div>
        );
      case 'contact':
        return (
          <div className="space-y-8">
            <PageHeading eyebrow="Contact" title="Get in touch" intro="For engineering leadership, construction technology and M4OS conversations." />
            <Card>
              <ul className="space-y-4 text-sm text-ink-300">
                {(preview || has(data.contactEmail)) && <li><span className="font-semibold text-ink-100">Email: </span>{has(data.contactEmail) ? <a className="text-blueprint hover:underline" href={`mailto:${data.contactEmail}`}>{data.contactEmail}</a> : <Placeholder>professional email you approve for publishing</Placeholder>}</li>}
                {(preview || has(data.linkedinUrl)) && <li><span className="font-semibold text-ink-100">LinkedIn: </span>{has(data.linkedinUrl) ? <a className="text-blueprint hover:underline" href={data.linkedinUrl} target="_blank" rel="noopener noreferrer">Profile</a> : <Placeholder>LinkedIn profile link</Placeholder>}</li>}
                {(preview || has(data.contactLinkUrl)) && <li>{has(data.contactLinkUrl) ? <a className="text-blueprint hover:underline" href={data.contactLinkUrl} target="_blank" rel="noopener noreferrer">{data.contactLinkLabel || 'Contact'}</a> : <Placeholder>optional contact link</Placeholder>}</li>}
                {has(data.productUrl) && <li><span className="font-semibold text-ink-100">M4OS: </span><a className="text-blueprint hover:underline" href={data.productUrl} rel="noopener">{data.productUrl.replace(/^https:\/\//, '')}</a></li>}
              </ul>
              {cvButton && <div className="pt-6">{cvButton}</div>}
            </Card>
          </div>
        );
      default:
        return (
          <div className="space-y-10">
            <section className="grid gap-8 lg:grid-cols-[1fr_auto] lg:items-center pt-4">
              <div className="space-y-4 min-w-0">
                <Eyebrow>{has(s.location) ? s.location : preview ? 'Location' : 'Professional profile'}</Eyebrow>
                <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-ink-100">{data.displayName}</h1>
                {has(data.position) && <p className="text-lg font-semibold text-blueprint">{data.position}</p>}
                <p className="text-xl text-ink-100 max-w-measure">{text(data.headline, 'professional headline')}</p>
                {(preview || has(s.tagline)) && <p className="text-sm text-ink-500">{text(s.tagline, 'tagline')}</p>}
                <div className="flex flex-wrap gap-2 pt-2">
                  {renderLink('experience', 'View experience', 'btn-primary', false)}
                  {renderLink('m4os', 'The M4OS journey', 'btn-secondary', false)}
                  {data.hasCv && cvUrl && <a href={cvUrl} className="btn-secondary" rel="noopener" download>Download CV</a>}
                </div>
              </div>
              <div className="shrink-0">
                {data.hasPhoto && photoUrl ? (
                  <img src={photoUrl} alt={`Photograph of ${data.displayName}`} className="h-40 w-40 sm:h-56 sm:w-56 rounded-2xl object-cover border border-ink-100/10" />
                ) : preview ? (
                  <div className="flex h-40 w-40 sm:h-56 sm:w-56 items-center justify-center rounded-2xl border-2 border-dashed border-warn/60 bg-warn/10 p-4 text-center text-xs text-warn">Placeholder: professional photograph</div>
                ) : null}
              </div>
            </section>

            {(preview || s.keyFacts.length > 0) && (
              <section aria-label="Key facts" className="grid gap-4 grid-cols-2 lg:grid-cols-4">
                {s.keyFacts.length === 0 && preview && <Placeholder>key facts</Placeholder>}
                {s.keyFacts.map((k) => (
                  <div key={k.label} className="rounded-xl border border-ink-100/10 bg-base-900/70 px-4 py-4">
                    <p className="text-2xl font-bold text-ink-100 tabular-nums">{k.value}</p>
                    <p className="text-xs text-ink-500">{k.label}</p>
                  </div>
                ))}
              </section>
            )}

            <section aria-labelledby="summary" className="grid gap-6 lg:grid-cols-[2fr_1fr]">
              <Card>
                <h2 id="summary" className="text-lg font-semibold text-ink-100 pb-4">Executive summary</h2>
                <p className="text-sm text-ink-300 whitespace-pre-line">{text(s.executiveSummary || data.introduction, 'executive summary')}</p>
              </Card>
              <Card>
                <h2 className="text-lg font-semibold text-ink-100 pb-4">Explore</h2>
                <ul className="space-y-2 text-sm">
                  {navItems.filter((p) => p.key !== 'home').map((p) => <li key={p.key}>{renderLink(p.key, `${p.label} →`, 'text-blueprint hover:underline', false)}</li>)}
                </ul>
              </Card>
            </section>

            {data.profile.some((p) => preview || has(p.text)) && (
              <section aria-labelledby="leadership" className="space-y-4">
                <h2 id="leadership" className="text-xl font-semibold text-ink-100">Leadership and transformation</h2>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {data.profile.filter((p) => preview || has(p.text)).map((p) => (
                    <Card key={p.topic}><h3 className="text-sm font-semibold text-ink-100 pb-2">{p.topic}</h3><p className="text-sm text-ink-300 whitespace-pre-line">{text(p.text, `your own words on ${p.topic.toLowerCase()}`)}</p></Card>
                  ))}
                </div>
              </section>
            )}

            {(preview || data.achievements.length > 0) && (
              <Card><h2 className="text-lg font-semibold text-ink-100 pb-4">Key achievements</h2>{listOr(data.achievements, 'achievements you want to show (with figures you can stand behind)')}</Card>
            )}
          </div>
        );
    }
  })();

  return (
    <div className="min-h-full bg-base-950 font-sans text-ink-100">
      <header className="sticky top-0 z-10 border-b border-ink-100/10 bg-base-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 sm:px-6 py-2">
          {renderLink('home', <span className="flex items-center gap-2"><img src="/logo-mark.png" alt="" className="h-7 w-7" /><span className="font-semibold text-ink-100">{data.displayName}</span></span>, 'shrink-0', page === 'home')}
          <nav aria-label="Site" className="flex flex-1 justify-end overflow-x-auto">
            <ul className="flex gap-2 whitespace-nowrap">
              {navItems.filter((p) => p.key !== 'home').map((p) => (
                <li key={p.key}>{renderLink(p.key, p.label, `inline-flex min-h-11 items-center rounded-md px-4 text-sm ${page === p.key ? 'bg-base-800 font-semibold text-ink-100' : 'text-ink-300 hover:text-ink-100'}`, page === p.key)}</li>
              ))}
            </ul>
          </nav>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 sm:px-6 py-10">{body}</main>
      <footer className="border-t border-ink-100/10">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-6 text-xs text-ink-500">
          <span>© {year} {data.displayName}</span>
          <span className="flex flex-wrap items-center gap-4">
            {has(data.productUrl) && <a className="hover:text-ink-300" href={data.productUrl} rel="noopener">Creator of M4OS</a>}
            <a className="inline-flex min-h-11 items-center hover:text-ink-300" href={M4OS_SIGN_IN_URL}>Enter M4OS</a>
          </span>
        </div>
      </footer>
    </div>
  );
}
