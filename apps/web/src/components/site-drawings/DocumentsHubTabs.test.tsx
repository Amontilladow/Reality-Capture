import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { DocumentsHubTabs, documentsHubDisciplines } from './DocumentsHubTabs';
import type { DocumentHubCounts } from '../../lib/api/site-drawings.api';

const counts: DocumentHubCounts = {
  categories: {
    SITE_DRAWING: { total: 12, disciplines: { CIVIL: 5, STRUCTURAL: 6, OTHER: 1 } },
    MAIN_CONTRACTOR_MATERIAL: { total: 2, disciplines: { MEP: 2 } },
    SUBCONTRACTOR_MATERIAL: { total: 0, disciplines: {} },
    MAIN_CONTRACTOR_CALCULATION: { total: 0, disciplines: {} },
    SUBCONTRACTOR_CALCULATION: { total: 0, disciplines: {} },
    METHOD_STATEMENT: { total: 3, disciplines: { CIVIL: 3 } },
  },
};

// Projects Documents Hub, Phase 2: two horizontal tab rows, category then discipline.
describe('DocumentsHubTabs', () => {
  it('shows the six categories in order, with counts, and the active one selected', () => {
    render(<DocumentsHubTabs category="SITE_DRAWING" discipline={null} counts={counts} onCategoryChange={() => {}} onDisciplineChange={() => {}} />);
    const cats = within(screen.getByRole('tablist', { name: 'Document category' })).getAllByRole('tab');
    expect(cats.map((t) => t.textContent)).toEqual([
      'Site Drawings12', 'Main Contractor Materials2', 'Subcontractor Materials0',
      'Main Contractor Calculations0', 'Subcontractor Calculations0', 'Method Statements3',
    ]);
    expect(cats[0]).toHaveAttribute('aria-selected', 'true');
  });

  it("shows each category's own disciplines, with All first", () => {
    const { rerender } = render(<DocumentsHubTabs category="SITE_DRAWING" discipline={null} counts={counts} onCategoryChange={() => {}} onDisciplineChange={() => {}} />);
    const names = () => within(screen.getByRole('tablist', { name: /disciplines/ })).getAllByRole('tab').map((t) => t.textContent?.replace(/\d+$/, ''));
    expect(names()).toEqual(['All', 'Civil', 'Structural', 'Architectural', 'MEP', 'ID', 'Other']);
    rerender(<DocumentsHubTabs category="MAIN_CONTRACTOR_CALCULATION" discipline={null} counts={counts} onCategoryChange={() => {}} onDisciplineChange={() => {}} />);
    expect(names()).toEqual(['All', 'Structural', 'MEP']);
    rerender(<DocumentsHubTabs category="METHOD_STATEMENT" discipline="CIVIL" counts={counts} onCategoryChange={() => {}} onDisciplineChange={() => {}} />);
    expect(names()).toEqual(['All', 'Civil', 'MEP']);
    expect(screen.getByRole('tab', { name: /^Civil/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('never hides unrecognised drawings: Other appears whenever it has any', () => {
    expect(documentsHubDisciplines('SITE_DRAWING', counts)).toContain('OTHER');
    const none = { categories: { ...counts.categories, SITE_DRAWING: { total: 11, disciplines: { CIVIL: 5, STRUCTURAL: 6 } } } };
    expect(documentsHubDisciplines('SITE_DRAWING', none)).not.toContain('OTHER');
    expect(documentsHubDisciplines('METHOD_STATEMENT', counts)).not.toContain('OTHER');
  });

  it('switches with a click and with the arrow keys', () => {
    const onCategory = vi.fn(); const onDiscipline = vi.fn();
    render(<DocumentsHubTabs category="SITE_DRAWING" discipline={null} counts={counts} onCategoryChange={onCategory} onDisciplineChange={onDiscipline} />);
    fireEvent.click(screen.getByRole('tab', { name: /Method Statements/ }));
    expect(onCategory).toHaveBeenCalledWith('METHOD_STATEMENT');
    fireEvent.click(screen.getByRole('tab', { name: /^Structural/ }));
    expect(onDiscipline).toHaveBeenCalledWith('STRUCTURAL');
    const first = screen.getByRole('tab', { name: /Site Drawings/ });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(onCategory).toHaveBeenLastCalledWith('MAIN_CONTRACTOR_MATERIAL');
  });

  it('Site Drawings show Main Contractor and Subcontractor before the disciplines, with their own counts; other categories do not', () => {
    const withParties: DocumentHubCounts = { ...counts, siteDrawingParties: { main_contractor: { total: 9, disciplines: { CIVIL: 4 } }, subcontractor: { total: 3, disciplines: { CIVIL: 1 } } } };
    const onParty = vi.fn();
    const { rerender } = render(<DocumentsHubTabs category="SITE_DRAWING" discipline={null} counts={withParties} party={null} onPartyChange={onParty} onCategoryChange={() => {}} onDisciplineChange={() => {}} />);
    const row = within(screen.getByRole('tablist', { name: 'Submitted by' })).getAllByRole('tab');
    expect(row.map((t) => t.textContent)).toEqual(['All12', 'Main Contractor9', 'Subcontractor3']);
    const lists = screen.getAllByRole('tablist').map((l) => l.getAttribute('aria-label'));
    expect(lists.indexOf('Submitted by')).toBeLessThan(lists.indexOf('Site Drawings disciplines'));
    fireEvent.click(row[2]);
    expect(onParty).toHaveBeenCalledWith('subcontractor');
    rerender(<DocumentsHubTabs category="SITE_DRAWING" discipline={null} counts={withParties} party="subcontractor" onPartyChange={onParty} onCategoryChange={() => {}} onDisciplineChange={() => {}} />);
    expect(screen.getByRole('tab', { name: /^Civil/ })).toHaveTextContent('1'); // disciplines follow the chosen party
    rerender(<DocumentsHubTabs category="METHOD_STATEMENT" discipline={null} counts={withParties} onPartyChange={onParty} onCategoryChange={() => {}} onDisciplineChange={() => {}} />);
    expect(screen.queryByRole('tablist', { name: 'Submitted by' })).not.toBeInTheDocument();
  });
});
