import { describe, it, expect } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useIssueFilters } from './useIssueFilters';

describe('useIssueFilters', () => {
  it('opens on the Open view with nothing selected', () => {
    const { result } = renderHook(() => useIssueFilters());
    expect(result.current.activeView).toBe('open');
    expect(result.current.selectedIds.size).toBe(0);
    expect(result.current.activeFilterCount).toBe(0);
  });

  it('Resolved and Closed are status views; picking another view clears the status', () => {
    const { result } = renderHook(() => useIssueFilters());
    act(() => result.current.selectView('resolved'));
    expect(result.current.quickFilter).toBe('all');
    expect(result.current.status).toBe('resolved');
    expect(result.current.activeView).toBe('resolved');

    act(() => result.current.selectView('overdue'));
    expect(result.current.quickFilter).toBe('overdue');
    expect(result.current.status).toBe('');
    expect(result.current.activeView).toBe('overdue');

    // A status chosen in the Status filter matches no quick view.
    act(() => result.current.setStatus('in_progress'));
    expect(result.current.activeView).toBeNull();
  });

  it('counts the More filters group once, and clears it', () => {
    const { result } = renderHook(() => useIssueFilters());
    act(() => {
      result.current.setPriority('high');
      result.current.setDiscipline('MEP');
      result.current.setDateFrom('2026-12-01');
    });
    expect(result.current.advancedActive).toBe(true);
    expect(result.current.activeFilterCount).toBe(2);
    act(() => result.current.clearAdvanced());
    expect(result.current.advancedActive).toBe(false);
    expect(result.current.activeFilterCount).toBe(1);
  });

  it('toggles one row, then selects all and clears all', () => {
    const { result } = renderHook(() => useIssueFilters());
    act(() => result.current.toggleSelect('a'));
    expect([...result.current.selectedIds]).toEqual(['a']);
    act(() => result.current.toggleSelectAll(['a', 'b', 'c']));
    expect(result.current.selectedIds.size).toBe(3);
    act(() => result.current.toggleSelectAll(['a', 'b', 'c']));
    expect(result.current.selectedIds.size).toBe(0);
  });
});
