/* PREVIEW ONLY: renders app routes against the mock API and lists unmatched calls and errors. */
import { describe, it, expect } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { installMockApi, unmatched } from './mock-api';

const ROUTES = (process.env.PREVIEW_ROUTES ?? '/projects').split(',');

describe('preview harness', () => {
  for (const path of ROUTES) {
    it(`renders ${path}`, async () => {
      installMockApi();
      const errors: string[] = [];
      const origErr = console.error;
      console.error = (...a: unknown[]) => { errors.push(String(a[0]).slice(0, 300)); };
      const { default: App } = await import('../App');
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      unmatched.length = 0;
      render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><App /></MemoryRouter></QueryClientProvider>);
      await new Promise((r) => setTimeout(r, 2500));
      const text = (document.querySelector('main')?.textContent ?? document.body.textContent) ?? '';
      console.error = origErr;
      console.log(`\n=== ${path}\nUNMATCHED:\n${[...new Set(unmatched)].join('\n')}\nERRORS:\n${errors.filter((e) => !/act\(|Future Flag|not wrapped/.test(e)).slice(0, 8).join('\n')}\nTEXT: ${text.slice(0, 600)}`);
      cleanup();
      expect(screen).toBeTruthy();
    }, 20000);
  }
});
