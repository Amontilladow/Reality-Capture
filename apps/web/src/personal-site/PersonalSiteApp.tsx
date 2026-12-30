import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { API_BASE, fetchPublishedProfile, sendOwnerMessage } from './published-profile';
import { PersonalSiteView } from '../components/personal-site/PersonalSiteView';
import { pageForPath, pageTitle, PERSONAL_SITE_PAGES, type PersonalSiteData, type PersonalSitePage } from '../components/personal-site/personal-site-data';

// The standalone public site served at moe.m4os.com (owner's spec, 27 Dec 2026). Its own small build
// (vite.personal.config.ts), with no sign-in, no account and no owner area; its one link into M4OS is the ordinary sign-in page.
//
// It reads ONLY the published snapshot from GET /public/owner-profile, which answers 404 until the owner has
// published and OWNER_PROFILE_PUBLIC is on. Plain fetch on purpose: the app's API client carries sign-in refresh
// and redirects that a public visitor must never trigger.

const SITE_URL = 'https://moe.m4os.com';

type Load = { state: 'loading' } | { state: 'ready'; data: PersonalSiteData } | { state: 'unavailable' };

function setMeta(name: string, content: string, attr: 'name' | 'property' = 'name') {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${name}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, name);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function setCanonical(url: string) {
  let el = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.rel = 'canonical';
    document.head.appendChild(el);
  }
  el.href = url;
}

/** schema.org Person, from published fields only. textContent, never innerHTML, so no markup can be injected. */
function setPersonJsonLd(data: PersonalSiteData) {
  const id = 'person-jsonld';
  document.getElementById(id)?.remove();
  const current = data.experience.find((e) => e.current);
  const json = {
    '@context': 'https://schema.org',
    '@type': 'Person',
    name: data.displayName,
    jobTitle: current?.position || data.position || undefined,
    worksFor: current?.employer ? { '@type': 'Organization', name: current.employer } : undefined,
    url: SITE_URL,
    sameAs: [data.linkedinUrl, data.productUrl].filter(Boolean),
    knowsLanguage: data.personalSite.languages,
  };
  const el = document.createElement('script');
  el.type = 'application/ld+json';
  el.id = id;
  el.textContent = JSON.stringify(json);
  document.head.appendChild(el);
}

export function PersonalSiteApp({ load = fetchPublishedProfile }: { load?: () => Promise<PersonalSiteData | null> }) {
  const location = useLocation();
  const [state, setState] = useState<Load>({ state: 'loading' });
  const page: PersonalSitePage | null = pageForPath(location.pathname);

  useEffect(() => {
    let live = true;
    load().then((data) => { if (live) setState(data ? { state: 'ready', data } : { state: 'unavailable' }); });
    return () => { live = false; };
  }, [load]);

  useEffect(() => {
    if (state.state !== 'ready') {
      if (state.state === 'unavailable') setMeta('robots', 'noindex');
      return;
    }
    const d = state.data;
    const title = page ? pageTitle(d, page) : `Page not found | ${d.displayName}`;
    document.title = title;
    const description = d.personalSite.seoDescription || d.headline;
    if (description) {
      setMeta('description', description);
      setMeta('og:description', description, 'property');
    }
    setMeta('og:title', title, 'property');
    setMeta('robots', page ? 'index,follow' : 'noindex');
    const path = PERSONAL_SITE_PAGES.find((p) => p.key === page)?.path ?? '/';
    setCanonical(`${SITE_URL}${path === '/' ? '/' : path}`);
    setMeta('og:url', `${SITE_URL}${path === '/' ? '/' : path}`, 'property');
    setPersonJsonLd(d);
    window.scrollTo?.(0, 0);
  }, [state, page]);

  if (state.state === 'loading') {
    return <div className="min-h-screen bg-base-950" aria-busy="true" />;
  }
  if (state.state === 'unavailable') {
    return (
      <main className="flex min-h-screen items-center justify-center bg-base-950 px-6 text-center font-sans">
        <div className="space-y-4">
          <img src="/logo-mark.png" alt="" className="mx-auto h-12 w-12" />
          <h1 className="text-2xl font-bold text-ink-100">This profile is not available yet</h1>
          <p className="text-sm text-ink-300">Please check back soon.</p>
        </div>
      </main>
    );
  }

  const renderLink = (to: PersonalSitePage, children: ReactNode, className: string, current: boolean) => {
    const path = PERSONAL_SITE_PAGES.find((p) => p.key === to)?.path ?? '/';
    return <Link to={path} className={className} aria-current={current ? 'page' : undefined}>{children}</Link>;
  };

  if (!page) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-base-950 px-6 text-center font-sans">
        <div className="space-y-4">
          <h1 className="text-2xl font-bold text-ink-100">Page not found</h1>
          {renderLink('home', 'Go to the profile', 'btn-primary', false)}
        </div>
      </main>
    );
  }

  const files = `${API_BASE}/public/owner-profile`;
  return (
    <PersonalSiteView
      data={state.data}
      mode="public"
      page={page}
      renderLink={renderLink}
      photoUrl={state.data.hasPhoto ? `${files}/photo` : null}
      imageUrl={(id) => `${files}/image/${encodeURIComponent(id)}`}
      sendMessage={sendOwnerMessage}
    />
  );
}
