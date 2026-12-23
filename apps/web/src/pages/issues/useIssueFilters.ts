import { useState } from 'react';
import { useDebouncedValue } from '../../lib/hooks/use-debounced-value';

export type QuickFilter = 'open' | 'all' | 'overdue' | 'critical' | 'mine';
export type View = QuickFilter | 'resolved' | 'closed';

// Everything the Issues list lets you narrow, search and pick: the quick
// view, the status/priority/assignee/location filters, the rarer "More
// filters", the phone Filters toggle and the row selection. The page and
// its list components read it from here.
export function useIssueFilters() {
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  // Opens on the Open view: what still needs work, not resolved or closed
  // issues (user test 19 Dec 2026). A link with ?issueId= or a status still
  // shows everything it asks for.
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('open');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // The phone list (IssueRecordList) has no checkbox column like the
  // desktop table's always-visible one; this is its "Select" mode toggle,
  // same pattern as CaptureGrid's own mobile selection affordance.
  const [mobileSelecting, setMobileSelecting] = useState(false);
  const [assignedTo, setAssignedTo] = useState('');
  const [discipline, setDiscipline] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // ── Building/level filter and grouping (same treatment as the Floor plans
  // sidebar). The filter is sent to the server with the rest, so it covers
  // every issue and not just the page on screen; the hierarchy tree is only
  // needed for building/level ORDER (levelOrder) and to scope the Level
  // filter's options to the selected building.
  const [buildingFilter, setBuildingFilter] = useState('');
  const [levelFilter, setLevelFilter] = useState('');

  // Assignee has its own dropdown; "More filters" holds the rest.
  const advancedActive = Boolean(discipline || dateFrom || dateTo);
  const activeFilterCount = [buildingFilter, levelFilter, status, priority, assignedTo].filter(Boolean).length + (advancedActive ? 1 : 0);
  function clearAdvanced() {
    setDiscipline('');
    setDateFrom('');
    setDateTo('');
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  // `ids` is every issue in the list on screen.
  function toggleSelectAll(ids: string[]) {
    setSelectedIds((prev) => (prev.size === ids.length ? new Set() : new Set(ids)));
  }

  // Views: one row of quick views with their counts, replacing the six
  // stat tiles and the separate quick-filter chips (Open, In progress and
  // Closed remain in the Status filter).
  const activeView: View | null = quickFilter !== 'all'
    ? (status ? null : quickFilter)
    : status === 'resolved' ? 'resolved' : status === 'closed' ? 'closed' : status ? null : 'all';
  function selectView(view: View) {
    if (view === 'resolved' || view === 'closed') {
      setQuickFilter('all');
      setStatus(view);
    } else {
      setQuickFilter(view);
      setStatus('');
    }
  }

  return {
    status, setStatus, priority, setPriority, quickFilter, setQuickFilter,
    search, setSearch, debouncedSearch,
    advancedOpen, setAdvancedOpen, filtersOpen, setFiltersOpen,
    mobileSelecting, setMobileSelecting,
    assignedTo, setAssignedTo, discipline, setDiscipline, dateFrom, setDateFrom, dateTo, setDateTo,
    buildingFilter, setBuildingFilter, levelFilter, setLevelFilter,
    selectedIds, setSelectedIds,
    advancedActive, activeFilterCount, clearAdvanced, toggleSelect, toggleSelectAll, activeView, selectView,
  };
}

export type IssueFilters = ReturnType<typeof useIssueFilters>;
