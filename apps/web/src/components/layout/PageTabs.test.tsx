import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FilterTabs, PageTabs, captureTabs, issueTabs, reportTabs, rfiTabs } from './PageTabs';
import { isNavItemActive } from './nav-visibility';
import { shareHandoff } from '../../lib/share/handoff';

// User test 19 Dec 2026: Reports, Drawings, Site capture and RFIs became one
// page each with tabs, and Snagging got Open, Fixed, Verified tabs.
describe('page tabs', () => {
  it('marks the current page and links to the others', () => {
    render(<MemoryRouter initialEntries={['/projects/p1/risk']}><PageTabs label="Reports" tabs={reportTabs('p1')} /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Risk' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Progress' })).toHaveAttribute('href', '/projects/p1/progress-report');
    expect(screen.getByRole('link', { name: 'Analytics' })).toHaveAttribute('href', '/projects/p1/reports');
  });

  it('groups the pages that used to be separate menu rows', () => {
    // Issues and Floor plans are one page (Moe, 19 Dec 2026).
    expect(issueTabs('p').map((t) => t.label)).toEqual(['Issues', 'Floor plans']);
    expect(captureTabs('p').map((t) => t.label)).toEqual(['BIM + Reality', 'BIM Models', 'Captures', 'Timeline']);
    expect(rfiTabs('p').map((t) => t.to)).toEqual(['/projects/p/rfis/main', '/projects/p/rfis/subcontractor']);
  });

  it('lights one sidebar row for every tab of its page', () => {
    const reports = { to: 'progress-report', label: 'Reports', icon: () => null as never, alsoActive: ['reports', 'risk'] };
    for (const path of ['/projects/p1/progress-report', '/projects/p1/reports', '/projects/p1/risk'])
      expect(isNavItemActive(path, '/projects/p1', reports)).toBe(true);
    expect(isNavItemActive('/projects/p1/issues', '/projects/p1', reports)).toBe(false);
  });

  it('filter tabs switch the list in place', () => {
    const onChange = vi.fn();
    render(<FilterTabs label="Snag status" value="open" onChange={onChange} tabs={[{ value: 'open', label: 'Open', count: 3 }, { value: 'fixed', label: 'Fixed', count: 1 }]} />);
    expect(screen.getByRole('tab', { name: /Open/ })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: /Fixed/ }));
    expect(onChange).toHaveBeenCalledWith('fixed');
  });
});

describe('Scan & Share hand-off', () => {
  it('passes the PDF to the Share page once', () => {
    const f = new File(['x'], 'scan.pdf', { type: 'application/pdf' });
    shareHandoff.put([f]);
    expect(shareHandoff.take()).toEqual([f]);
    expect(shareHandoff.take()).toBeNull();
  });
});
