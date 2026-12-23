import { Listbox } from '../../components/ui/Listbox';
import { SearchIcon } from '../../components/ui/icons';
import type { ProjectHierarchy } from '../../lib/api/projects.api';
import {
  STATUS_LABELS, PRIORITY_LABELS, ISSUE_STATUSES, ISSUE_PRIORITIES, ISSUE_DISCIPLINE_LABELS,
} from '../../lib/constants/issue-constants';
import type { IssueFilters } from './useIssueFilters';

// Search, the filter dropdowns and the "More filters" panel.
export function IssueFilterBar({ filters, desktop, hierarchy, levelOptionsForFilter, members }: {
  filters: IssueFilters;
  desktop: boolean;
  hierarchy: ProjectHierarchy[];
  levelOptionsForFilter: ProjectHierarchy['levels'];
  members: { userId: string; firstName?: string | null; lastName?: string | null; email?: string | null }[];
}) {
  const {
    status, setStatus, priority, setPriority, setQuickFilter, search, setSearch,
    advancedOpen, setAdvancedOpen, filtersOpen, setFiltersOpen,
    assignedTo, setAssignedTo, discipline, setDiscipline, dateFrom, setDateFrom, dateTo, setDateTo,
    buildingFilter, setBuildingFilter, levelFilter, setLevelFilter,
    advancedActive, activeFilterCount, clearAdvanced,
  } = filters;
  return (
    <>
      {/* Filters: search, then one dropdown per filter; the rarer ones
          (discipline, dates) sit behind "More filters". Phones get one
          Filters button instead of a row of dropdowns. */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative w-full md:w-72">
          <SearchIcon className="w-5 h-5 absolute left-4 top-1/2 -translate-y-1/2 text-ink-500 pointer-events-none" strokeWidth={1.8} />
          <input
            className="field-input !h-10 !pl-12"
            placeholder="Search issues"
            aria-label="Search issues"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {!desktop && (
          <button
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((v) => !v)}
            className="btn-secondary"
          >
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </button>
        )}
        <div className={desktop ? 'contents' : filtersOpen ? 'w-full grid grid-cols-1 gap-2' : 'hidden'}>
          <Listbox
            className={filterClass(status)}
            aria-label="Filter by status"
            value={status}
            onChange={(e) => { setStatus(e.target.value); setQuickFilter('all'); }}
          >
            <option value="">Status: all</option>
            {ISSUE_STATUSES.map((st) => (
              <option key={st} value={st}>{STATUS_LABELS[st]}</option>
            ))}
          </Listbox>
          <Listbox className={filterClass(priority)} aria-label="Filter by priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="">Priority: all</option>
            {ISSUE_PRIORITIES.map((p) => (
              <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>
            ))}
          </Listbox>
          <Listbox
            className={filterClass(buildingFilter)}
            aria-label="Filter by building"
            value={buildingFilter}
            onChange={(e) => { setBuildingFilter(e.target.value); setLevelFilter(''); }}
          >
            <option value="">Building: all</option>
            {hierarchy.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </Listbox>
          {buildingFilter && (
            <Listbox className={filterClass(levelFilter)} aria-label="Filter by level" value={levelFilter} onChange={(e) => setLevelFilter(e.target.value)}>
              <option value="">Level: all</option>
              {levelOptionsForFilter.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </Listbox>
          )}
          <Listbox className={filterClass(assignedTo)} aria-label="Filter by assignee" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
            <option value="">Assignee: anyone</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>{[m.firstName, m.lastName].filter(Boolean).join(' ') || m.email}</option>
            ))}
          </Listbox>
          <button
            type="button"
            aria-expanded={advancedOpen}
            onClick={() => setAdvancedOpen((v) => !v)}
            className={`btn-secondary !h-10 ${advancedActive ? '!border-blueprint/70 !text-ink-100' : ''}`}
          >
            <FiltersIcon /> More filters{advancedActive ? ' •' : ''}
          </button>
        </div>
      </div>

      {advancedOpen && (
        <div className="panel p-4 grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <div>
            <label className="field-label" htmlFor="fDiscipline">Discipline</label>
            <Listbox id="fDiscipline" className="field-input" value={discipline} onChange={(e) => setDiscipline(e.target.value)}>
              <option value="">Any</option>
              {Object.entries(ISSUE_DISCIPLINE_LABELS).map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </Listbox>
          </div>
          <div>
            <label className="field-label" htmlFor="fDateFrom">Created from</label>
            <input id="fDateFrom" type="date" className="field-input" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </div>
          <div className="flex gap-2">
            <div className="flex-1">
              <label className="field-label" htmlFor="fDateTo">Created to</label>
              <input id="fDateTo" type="date" className="field-input" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </div>
            {advancedActive && (
              <button onClick={clearAdvanced} className="btn-ghost !px-2 shrink-0" title="Clear these filters">
                Clear
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}

// A filter dropdown as a rounded button; it takes the accent edge while a
// value is chosen, so active filters are visible at a glance.
function filterClass(value: string) {
  return `field-input !h-10 !w-full md:!w-auto !rounded-full !px-4 ${value ? '!border-blueprint/70 !text-ink-100' : ''}`;
}

function FiltersIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path d="M4 6h16M7 12h10M10 18h4" strokeLinecap="round" />
    </svg>
  );
}
