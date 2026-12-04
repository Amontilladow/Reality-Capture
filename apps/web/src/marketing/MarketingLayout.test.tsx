import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { MarketingLayout } from './MarketingLayout';

const LABELS = ['Platform', 'Drawings', 'BIM', 'Project management', 'Reality Capture', 'How it works'];

const renderLayout = (path = '/') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <MarketingLayout>
        <p>content</p>
      </MarketingLayout>
    </MemoryRouter>,
  );

describe('MarketingLayout responsive menu', () => {
  it('offers a menu button for widths where the desktop nav is hidden, closed by default', () => {
    renderLayout();
    const button = screen.getByRole('button', { name: 'Open menu' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button.className).toContain('lg:hidden');
    expect(document.getElementById('mobile-menu')).toBeNull();
  });

  it('opens a menu with every section link, with the same hrefs as the desktop nav', async () => {
    const user = userEvent.setup();
    renderLayout();
    await user.click(screen.getByRole('button', { name: 'Open menu' }));
    const menu = document.getElementById('mobile-menu')!;
    expect(screen.getByRole('button', { name: 'Close menu' })).toHaveAttribute('aria-expanded', 'true');
    for (const label of LABELS) expect(within(menu).getByRole('link', { name: label })).toBeInTheDocument();
    expect(within(menu).getByRole('link', { name: 'Platform' })).toHaveAttribute('href', '/product');
    expect(within(menu).getByRole('link', { name: 'Drawings' })).toHaveAttribute('href', '/product/drawing-management');
  });

  it('closes on Escape and returns focus to the button', async () => {
    const user = userEvent.setup();
    renderLayout();
    await user.click(screen.getByRole('button', { name: 'Open menu' }));
    await user.keyboard('{Escape}');
    expect(document.getElementById('mobile-menu')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open menu' })).toHaveFocus();
  });

  it('closes after choosing a route link', async () => {
    const user = userEvent.setup();
    renderLayout('/');
    await user.click(screen.getByRole('button', { name: 'Open menu' }));
    await user.click(within(document.getElementById('mobile-menu')!).getByRole('link', { name: 'Platform' }));
    expect(document.getElementById('mobile-menu')).toBeNull();
  });

  it('toggles closed with the same button', async () => {
    const user = userEvent.setup();
    renderLayout();
    await user.click(screen.getByRole('button', { name: 'Open menu' }));
    await user.click(screen.getByRole('button', { name: 'Close menu' }));
    expect(document.getElementById('mobile-menu')).toBeNull();
  });
});

describe('prerendered HTML (SEO)', () => {
  const html = renderToString(
    <StaticRouter location="/product">
      <MarketingLayout>
        <p>content</p>
      </MarketingLayout>
    </StaticRouter>,
  );

  it('carries each section link exactly once (menu is not rendered while closed)', () => {
    for (const href of ['/product', '/product/drawing-management', '/product/bim-coordination', '/product/construction-project-management', '/product/reality-capture', '/#how-it-works']) {
      const count = html.split(`href="${href}"`).length - 1;
      // /product also appears in the footer nav.
      expect(count, href).toBe(href.startsWith('/product') ? 2 : 1);
    }
    expect(html).not.toContain('id="mobile-menu"');
  });

  it('keeps the desktop nav in the HTML for crawlers', () => {
    expect(html).toContain('aria-label="Main"');
  });
});
