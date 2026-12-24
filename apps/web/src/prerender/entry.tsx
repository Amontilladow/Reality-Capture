/* eslint-disable react-refresh/only-export-components -- build-time SSR entry, never mounted in the browser */
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { MARKETING_COMPONENTS } from '../marketing/routes';

// Loaded by scripts/prerender.mjs through Vite's SSR loader at build time.
export function renderMarketingPage(path: string): string {
  const Component = MARKETING_COMPONENTS[path];
  if (!Component) throw new Error(`No marketing component registered for ${path}`);
  return renderToString(
    <StaticRouter location={path}>
      <Component />
    </StaticRouter>,
  );
}

export * from '../marketing/seo';
export * from '../marketing/page-registry';
export * from '../marketing/agent-discovery';
