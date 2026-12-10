import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelpCard } from './AppShell';

describe('Help & training sidebar link', () => {
  it('opens /projects/help in a new tab, securely, and keeps the app tab in place', () => {
    render(<MemoryRouter><HelpCard /></MemoryRouter>);
    const link = screen.getByRole('link', { name: /help & training/i });
    expect(link).toHaveAttribute('href', '/projects/help');
    expect(link).toHaveAttribute('target', '_blank');
    const rel = link.getAttribute('rel') ?? '';
    expect(rel).toContain('noopener');
    expect(rel).toContain('noreferrer');
  });
});
