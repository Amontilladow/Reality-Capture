import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Placeholder } from '../owner-profile/AboutDeveloperView';
import { PERSONAL_SITE_PAGES, type PersonalSiteData, type PersonalSitePage } from './personal-site-data';
import { Bracket, PersonalSiteHome, ProjectCard, Reveal, signatureUrl } from './PersonalSiteHome';
import { PersonalContactForm, type SendPersonalMessage } from './PersonalContactForm';
import { MoeLockup, MoeLogo } from './MoeLogo';
import { usePersonalSiteMotion } from './personal-site-motion';
import { M4OS_SIGN_IN_URL } from './personal-site-links';
import './personal-site.css';

// The personal website at moe.m4os.com, shared by the public site and the owner's preview in Future updates.
// MOE is its own brand (owner's brief, 31 Dec 2026): the MA monogram and the "Muhamed M. Alkhateeb" wordmark lead,
// and M4OS appears only as one of his projects. One visual language on every page (personal-site.css).
//
// mode 'preview' (owner only): every empty field shows as a dashed placeholder, and portfolio items the owner has
// not authorised are shown with a "hidden on the public site" mark. mode 'public': empty fields and sections are
// left out and nothing can show a placeholder. This component has no edit or owner control of any kind. Its one way
// into M4OS is the footer link to the ordinary M4OS sign-in page (owner's word, 30 Dec 2026). Signing in happens on
// www.m4os.com with the same account, so no owner area is reachable here and owner rights stay server-verified.

export { M4OS_SIGN_IN_URL };

export type PersonalSiteMode = 'preview' | 'public';
export type RenderLink = (page: PersonalSitePage, children: ReactNode, className: string, current: boolean) => ReactNode;

const has = (s: string | undefined | null) => !!s && s.trim() !== '';
const year = new Date().getFullYear();
const two = (n: number) => String(n).padStart(2, '0');

function Bullets({ items }: { items: string[] }) {
  return <ul className="ps-bullets ps-small">{items.map((x) => <li key={x}>{x}</li>)}</ul>;
}

/** The first panel of an inner page: bracketed index and the page title in oversized capitals. */
function PageHero({ index, title, light, intro, children }: { index: string; title: string; light?: string; intro?: ReactNode; children?: ReactNode }) {
  return (
    <section className="ps-panel ps-panel-top ps-light">
      <div className="ps-wrap pb-12 pt-10 lg:pb-16 lg:pt-16">
        <Bracket className="ps-fade pb-6">{index}</Bracket>
        <h1 className="ps-title ps-fade" style={{ ['--d' as string]: '80ms' }}>
          <span className="ps-display block">{title}</span>
          {light && ' '}
          {light && <span className="ps-thin block">{light}</span>}
        </h1>
        {intro && <div className="ps-lead ps-measure ps-fade pt-8" style={{ ['--d' as string]: '160ms' }}>{intro}</div>}
        {children}
      </div>
    </section>
  );
}

function SiteHeader({ items, page, renderLink, name }: {
  items: (typeof PERSONAL_SITE_PAGES)[number][];
  page: PersonalSitePage;
  renderLink: RenderLink;
  name: string;
}) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => { setOpen(false); }, [page]);
  // A closed menu is out of reach for keyboard and screen readers (React 18 has no inert prop).
  useEffect(() => { panel.current?.toggleAttribute('inert', !open); }, [open]);
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.querySelector<HTMLElement>('a')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setOpen(false); button.current?.focus(); }
      if (e.key === 'Tab' && panel.current) {
        const f = Array.from(panel.current.querySelectorAll<HTMLElement>('a, button'));
        if (f.length === 0) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; document.removeEventListener('keydown', onKey); };
  }, [open]);

  const nav = items.filter((p) => p.key !== 'home');
  const brand = (dark?: boolean) => renderLink('home',
    <span className="flex items-center gap-4"><MoeLogo tone={dark ? 'ivory' : 'ink'} title="MOE" className="h-6 w-auto sm:h-7" /><span className="ps-fullname hidden border-l border-[color:var(--line-strong)] pl-4 sm:inline">{name}</span></span>,
    'inline-flex min-h-11 items-center', page === 'home');

  return (
    <>
      <header className={`ps-header rounded-t-[var(--radius)] bg-[color:var(--ivory)] text-[color:var(--ink)] ${scrolled ? 'is-scrolled' : ''}`}>
        <div className="ps-wrap flex items-center justify-between gap-4 py-4">
          {brand()}
          <nav aria-label="Site" className="hidden lg:block">
            <ul className="flex">
              {nav.map((p) => <li key={p.key} className="flex">{renderLink(p.key, p.label, 'ps-navcell', page === p.key)}</li>)}
            </ul>
          </nav>
          <button ref={button} type="button" className="ps-menu-btn lg:hidden" aria-expanded={open} aria-controls="ps-menu" onClick={() => setOpen((o) => !o)}>
            <span>{open ? 'Close' : 'Menu'}</span><span className="ps-burger" aria-hidden="true" />
          </button>
        </div>
      </header>
      <div id="ps-menu" ref={panel} className={`ps-menu ps-dark ps-grid-bg lg:hidden ${open ? 'is-open' : ''}`} role="dialog" aria-modal="true" aria-label="Site menu" aria-hidden={!open}>
        <div className="ps-wrap flex items-center justify-between gap-4 py-4 ps-menu-top">
          {brand(true)}
          <button type="button" className="ps-menu-btn" aria-expanded={open} aria-controls="ps-menu" onClick={() => { setOpen(false); button.current?.focus(); }}>
            <span>Close</span><span className="ps-burger" aria-hidden="true" />
          </button>
        </div>
        <nav aria-label="Site menu" className="ps-wrap flex flex-1 flex-col justify-center py-10">
          <ul>
            {items.map((p, i) => (
              <li key={p.key} style={{ ['--i' as string]: String(i) }} className="contents">
                {renderLink(p.key, <><span>{p.key === 'home' ? 'Home' : p.label}</span><span className="ps-index">{two(i + 1)}</span></>, 'ps-menu-link', page === p.key)}
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </>
  );
}

export function PersonalSiteView({
  data, mode, page, renderLink, photoUrl, imageUrl, sendMessage,
}: {
  data: PersonalSiteData;
  mode: PersonalSiteMode;
  page: PersonalSitePage;
  renderLink: RenderLink;
  photoUrl?: string | null;
  /** Link to a site picture (project image or second portrait) by its id; null when it cannot be shown. */
  imageUrl?: (id: string) => string | null;
  /** Sends a Contact page message to the owner; left out in the owner's preview, where the form cannot send. */
  sendMessage?: SendPersonalMessage;
}) {
  const preview = mode === 'preview';
  const s = data.personalSite;
  const root = useRef<HTMLDivElement>(null);
  usePersonalSiteMotion(root, [data, page]);
  const text = (value: string, label: string) => (has(value) ? value : preview ? <Placeholder>{label}</Placeholder> : null);
  const listOr = (list: string[], label: string) =>
    list.length > 0 ? <Bullets items={list} /> : preview ? <Placeholder>{label}</Placeholder> : null;
  const portfolio = preview ? s.portfolio : s.portfolio.filter((p) => p.authorised !== false);
  const hasContact = has(data.contactEmail) || has(data.linkedinUrl) || has(data.contactLinkUrl);
  const navItems = PERSONAL_SITE_PAGES.filter((p) =>
    preview || p.key === 'home' || p.key === 'experience' || p.key === 'm4os'
    || (p.key === 'expertise' && (s.expertiseGroups.length > 0 || data.expertise.length > 0))
    || (p.key === 'portfolio' && portfolio.length > 0)
    || (p.key === 'contact' && (hasContact || !!sendMessage)));
  const indexOf = (key: PersonalSitePage) => {
    const pages = navItems.filter((p) => p.key !== 'home');
    return `${two(pages.findIndex((p) => p.key === key) + 1)} / ${two(pages.length)}`;
  };
  const picture = (id: string) => (id && imageUrl ? imageUrl(id) : null);

  // No CV download on the personal site: the owner's call (30 Dec 2026), "I don't need downloadable cv here".

  const body = (() => {
    switch (page) {
      case 'experience': {
        const first = data.experience[data.experience.length - 1];
        const since = first?.startDate?.match(/\d{4}/)?.[0];
        return (
          <>
            <PageHero index={indexOf('experience')} title="Experience" light={since ? `Since ${since}` : undefined} />
            <section className="ps-panel ps-dark ps-grid-bg" aria-label="Roles">
              <div className="ps-wrap ps-pad">
                {data.experience.length === 0 && preview && <Placeholder>employers, positions, dates and responsibilities</Placeholder>}
                <ol>
                  {data.experience.map((e, i) => (
                    <Reveal as="li" key={`${e.employer}-${i}`} className="ps-role">
                      <div className="space-y-2">
                        <p className="ps-caption tabular-nums">{text(e.startDate, 'start date')}{' – '}{e.current ? 'Present' : text(e.endDate, 'end date')}</p>
                        {e.current && <p className="ps-label text-[color:var(--mint)]">Current role</p>}
                      </div>
                      <div className="space-y-2">
                        <h2 className="ps-h3">{text(e.position, 'position')}</h2>
                        <p className="ps-small">{text(e.employer, 'employer')}</p>
                        {has(e.location) && <p className="ps-small ps-muted">{e.location}</p>}
                      </div>
                      <div className="space-y-6">
                        {e.responsibilities.length > 0
                          ? <Bullets items={e.responsibilities} />
                          : preview ? <Placeholder>responsibilities in this role</Placeholder> : null}
                        {e.achievements.length > 0 && (
                          <div className="space-y-4">
                            <p className="ps-label">Results</p>
                            <Bullets items={e.achievements} />
                          </div>
                        )}
                      </div>
                    </Reveal>
                  ))}
                </ol>
              </div>
            </section>
            {(preview || s.education.length > 0 || s.memberships.length > 0 || s.training.length > 0) && (
              <section className="ps-panel ps-light" aria-label="Education and training">
                <div className="ps-wrap ps-pad grid gap-12 lg:grid-cols-3">
                  {(preview || s.education.length > 0) && <Reveal><Bracket className="pb-4">education</Bracket>{listOr(s.education, 'degree, university and years')}</Reveal>}
                  {(preview || s.memberships.length > 0) && <Reveal delay={80}><Bracket className="pb-4">memberships</Bracket>{listOr(s.memberships, 'memberships')}</Reveal>}
                  {(preview || s.training.length > 0) && <Reveal delay={160}><Bracket className="pb-4">training</Bracket>{listOr(s.training, 'courses and certificates')}</Reveal>}
                </div>
              </section>
            )}
          </>
        );
      }
      case 'expertise':
        return (
          <>
            <PageHero index={indexOf('expertise')} title="Expertise" />
            <section className="ps-panel ps-dark ps-grid-bg" aria-label="Areas of expertise">
              <div className="ps-wrap ps-pad space-y-16">
                {s.expertiseGroups.length > 0 ? (
                  <div className="ps-cells">
                    {s.expertiseGroups.map((g, i) => (
                      <Reveal key={g.title} delay={(i % 2) * 80}>
                        <h2 className="flex items-baseline gap-4 pb-6"><span className="ps-index">{two(i + 1)}</span><span className="ps-h3">{g.title}</span></h2>
                        <Bullets items={g.items} />
                      </Reveal>
                    ))}
                  </div>
                ) : data.expertise.length > 0 ? (
                  <ul className="ps-list">{data.expertise.map((x) => <li key={x} className="ps-caption">{x}</li>)}</ul>
                ) : preview ? <Placeholder>areas of expertise</Placeholder> : null}
              </div>
            </section>
            {(s.tools.length > 0 || s.languages.length > 0) && (
              <section className="ps-panel ps-light" aria-label="Software and languages">
                <div className="ps-wrap ps-pad grid gap-12 lg:grid-cols-2">
                  {s.tools.length > 0 && (
                    <Reveal>
                      <Bracket className="pb-4">software</Bracket>
                      <ul className="flex flex-wrap gap-x-6 gap-y-4">{s.tools.map((x) => <li key={x} className="ps-caption ps-dot">{x}</li>)}</ul>
                    </Reveal>
                  )}
                  {s.languages.length > 0 && (
                    <Reveal delay={80}>
                      <Bracket className="pb-4">languages</Bracket>
                      <ul className="flex flex-wrap gap-x-6 gap-y-4">{s.languages.map((x) => <li key={x} className="ps-caption ps-dot">{x}</li>)}</ul>
                    </Reveal>
                  )}
                </div>
              </section>
            )}
          </>
        );
      case 'm4os':
        return (
          <>
            <PageHero index={indexOf('m4os')} title="M4OS" intro="The engineering platform I design and build for construction projects." />
            <section className="ps-panel ps-dark ps-grid-bg" aria-label="About M4OS">
              <div className="ps-wrap ps-pad space-y-20">
                <div className="ps-cells">
                  <Reveal><h2 className="ps-h3 pb-4">What it is</h2><p className="ps-small whitespace-pre-line">{text(data.productVision, 'the vision for M4OS, in your words')}</p></Reveal>
                  <Reveal delay={80}><h2 className="ps-h3 pb-4">Why I built it</h2><p className="ps-small whitespace-pre-line">{text(data.productMotivation, 'the motivation behind M4OS, in your words')}</p></Reveal>
                </div>
                <section aria-labelledby="m4os-delivered" className="space-y-8">
                  <Reveal><Bracket className="pb-4">delivered</Bracket><h2 id="m4os-delivered" className="ps-h2">In use today</h2></Reveal>
                  {s.m4osDelivered.length === 0 && preview && <Placeholder>capabilities you have delivered</Placeholder>}
                  <div className="ps-cells">
                    {s.m4osDelivered.map((m, i) => (
                      <Reveal key={m.title} delay={(i % 2) * 80}>
                        <h3 className="flex items-baseline gap-4 pb-4"><span className="ps-index">{two(i + 1)}</span><span className="ps-caption">{m.title}</span></h3>
                        <p className="ps-small">{m.text}</p>
                      </Reveal>
                    ))}
                  </div>
                </section>
                {(preview || s.m4osPlanned.length > 0) && (
                  <section aria-labelledby="m4os-planned" className="space-y-8">
                    <Reveal><Bracket className="pb-4">planned</Bracket><h2 id="m4os-planned" className="ps-h2">Coming next</h2></Reveal>
                    {s.m4osPlanned.length === 0 && preview && <Placeholder>planned capabilities you are happy to mention publicly</Placeholder>}
                    <div className="ps-cells">
                      {s.m4osPlanned.map((m, i) => (
                        <Reveal key={m.title} delay={(i % 2) * 80}>
                          <h3 className="flex items-baseline gap-4 pb-4"><span className="ps-index">{two(i + 1)}</span><span className="ps-caption">{m.title}</span></h3>
                          <p className="ps-small">{m.text}</p>
                        </Reveal>
                      ))}
                    </div>
                  </section>
                )}
                {(preview || has(s.m4osArchitecture)) && (
                  <Reveal><Bracket className="pb-4">architecture</Bracket><p className="ps-small ps-measure whitespace-pre-line">{text(s.m4osArchitecture, 'architecture summary')}</p></Reveal>
                )}
                {has(data.productUrl) && <div><a href={data.productUrl} className="ps-btn ps-btn-mint" rel="noopener">Visit m4os.com</a></div>}
              </div>
            </section>
          </>
        );
      case 'portfolio':
        return (
          <>
            <PageHero index={indexOf('portfolio')} title="Projects" light={portfolio.length > 0 ? `${portfolio.length} selected` : undefined} />
            <section className="ps-panel ps-dark ps-grid-bg" aria-label="Projects">
              <div className="ps-wrap ps-pad">
                {preview && <p className="ps-small pb-10">Owner preview: items marked “Hidden on the public site” stay private until you tick that you are authorised to publish them.</p>}
                {portfolio.length === 0 && preview && <Placeholder>projects, technical achievements and product initiatives</Placeholder>}
                <ul className="ps-projects-wide">
                  {portfolio.map((p, i) => (
                    <Reveal as="li" key={p.title} delay={(i % 2) * 80}>
                      <ProjectCard p={p} img={picture(p.imageId)} preview={preview} index={i} numbered />
                      {has(p.summary) && <p className="ps-small pt-4">{p.summary}</p>}
                    </Reveal>
                  ))}
                </ul>
              </div>
            </section>
          </>
        );
      case 'contact':
        return (
          <PageHero index={indexOf('contact')} title="Get in" light="touch" intro="Send me a message and I will reply by email.">
            <div className="ps-rule mt-12 pt-12">
              <PersonalContactForm send={sendMessage} linkedinUrl={has(data.linkedinUrl) ? data.linkedinUrl : undefined} />
              {(has(data.contactEmail) || has(data.contactLinkUrl)) && (
                <ul className="ps-list mt-12 ps-small">
                  {has(data.contactEmail) && <li><span className="ps-label pr-4">Email</span><a className="ps-link" href={`mailto:${data.contactEmail}`}>{data.contactEmail}</a></li>}
                  {has(data.contactLinkUrl) && <li><a className="ps-link" href={data.contactLinkUrl} target="_blank" rel="noopener noreferrer">{data.contactLinkLabel || 'Contact'}</a></li>}
                </ul>
              )}
            </div>
          </PageHero>
        );
      default:
        return <PersonalSiteHome data={data} preview={preview} renderLink={renderLink} photoUrl={photoUrl} imageUrl={imageUrl} />;
    }
  })();

  return (
    <div ref={root} className="ps-site min-h-full">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:bg-[color:var(--ivory)] focus:px-4 focus:py-2">Skip to content</a>
      <SiteHeader items={navItems} page={page} renderLink={renderLink} name={data.displayName} />
      <main id="main"><div key={page} className="ps-page">{body}</div></main>
      <footer className="text-[color:var(--ivory)]">
        <div className="ps-wrap pt-16">
          <div className="grid gap-10 border-b border-[rgba(242,238,230,.14)] pb-12 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-start">
            <div className="flex flex-wrap items-end gap-x-10 gap-y-6">
              {renderLink('home', <MoeLockup tone="ivory" name={data.displayName} />, 'inline-flex min-h-11 items-center self-start', false)}
              <img src={signatureUrl('ivory', preview)} alt="" aria-hidden="true" loading="lazy" decoding="async" width={1200} height={339} className="ps-signature-hand ps-signature-hand-sm" />
            </div>
            <nav aria-label="Footer">
              <ul className="grid grid-cols-2 gap-x-10 gap-y-2 sm:flex sm:flex-wrap sm:gap-x-8">
                {navItems.filter((p) => p.key !== 'home').map((p) => (
                  <li key={p.key}>{renderLink(p.key, p.label, 'ps-label inline-flex min-h-11 items-center !text-[color:var(--ivory)] hover:!text-[color:var(--mint)]', page === p.key)}</li>
                ))}
                {has(data.linkedinUrl) && <li><a className="ps-label inline-flex min-h-11 items-center !text-[color:var(--ivory)] hover:!text-[color:var(--mint)]" href={data.linkedinUrl} target="_blank" rel="noopener noreferrer">LinkedIn</a></li>}
              </ul>
            </nav>
          </div>
          <div aria-hidden="true" className="ps-signature pt-10"><MoeLogo tone="ivory" className="h-auto w-full" /></div>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 pb-8 pt-4 text-xs text-[#9A958B]">
            <span>© {year} {data.displayName}</span>
            <span className="flex flex-wrap items-center gap-6">
              {has(data.productUrl) && <a className="inline-flex min-h-11 items-center hover:text-[color:var(--ivory)]" href={data.productUrl} rel="noopener">M4OS</a>}
              <a className="inline-flex min-h-11 items-center hover:text-[color:var(--ivory)]" href={M4OS_SIGN_IN_URL}>Enter M4OS</a>
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
