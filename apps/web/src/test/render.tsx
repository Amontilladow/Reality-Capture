import type { ReactElement, ReactNode } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Shared wrapper for page tests: a fresh QueryClient (no retries, so a
// rejected mock surfaces at once) and a MemoryRouter. With `path`, the page
// is mounted on that route pattern so useParams works; `extraRoutes` adds
// stub pages that navigation can land on.
export function renderWithProviders(
  ui: ReactElement,
  { route = '/', path, extraRoutes }: { route?: string; path?: string; extraRoutes?: Record<string, ReactNode> } = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[route]}>
        {path || extraRoutes ? (
          <Routes>
            <Route path={path ?? '*'} element={ui} />
            {Object.entries(extraRoutes ?? {}).map(([p, el]) => <Route key={p} path={p} element={el} />)}
          </Routes>
        ) : ui}
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, client };
}
