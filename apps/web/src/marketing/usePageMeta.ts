import { useEffect } from 'react';
import { absoluteUrl, type MarketingPage } from './page-registry';

function setMeta(selector: string, create: () => HTMLElement, attr: string, value: string) {
  let el = document.head.querySelector<HTMLElement>(selector);
  if (!el) {
    el = create();
    document.head.appendChild(el);
  }
  el.setAttribute(attr, value);
}

// The prerendered HTML already carries the correct <head> for a first page
// load. This keeps title/description/canonical/robots right when a visitor
// moves between marketing pages client-side (no reload, so no new HTML).
export function usePageMeta(page: MarketingPage) {
  useEffect(() => {
    document.title = page.title;
    setMeta('meta[name="description"]', () => Object.assign(document.createElement('meta'), { name: 'description' }), 'content', page.description);
    setMeta('meta[name="robots"]', () => Object.assign(document.createElement('meta'), { name: 'robots' }), 'content', page.indexable ? 'index, follow' : 'noindex, nofollow');
    setMeta('link[rel="canonical"]', () => Object.assign(document.createElement('link'), { rel: 'canonical' }), 'href', absoluteUrl(page.path));
  }, [page]);
}
