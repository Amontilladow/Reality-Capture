import { AnimatedButton } from '../../components/ui/AnimatedIcon';
import aTrash from 'react-useanimations/lib/trash2';
import { confirmDialog } from '../../store/confirm.store';
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { listAllProjectCaptures } from '../../lib/api/buildlens.api';
import { bulkDeleteCaptures } from '../../lib/api/captures.api';
import { apiErrorMessage } from '../../lib/api/client';
import { getProject, getHierarchy, type ProjectHierarchy } from '../../lib/api/projects.api';
import { BuildingIcon, LevelIcon } from '../../components/ui/icons';
import { PageTabs, captureTabs } from '../../components/layout/PageTabs';
import { projectKeys, captureKeys, captureLocationKeys, viewerKeys } from '../../lib/query-keys';
import { listCameraLocations, updateCapture } from '../../lib/api/captures.api';
import { cameraLocationLabel } from '../../lib/camera-locations';
import { REALITY_EYEBROW } from '../../lib/reality';
import { Input, SelectField } from '../../components/ui/Field';
import { Listbox } from '../../components/ui/Listbox';

// sortLocations, LocationRow and Chevron are shared with BuildLensPageClassic.tsx.
export interface LocationSummary {
  locationId: string;
  label: string;
  count: number;
  mostRecent: string;
}

export type SortMode = 'recent' | 'alpha';

export function sortLocations(rows: LocationSummary[], mode: SortMode): LocationSummary[] {
  const sorted = [...rows];
  if (mode === 'alpha') {
    sorted.sort((a, b) => a.label.localeCompare(b.label));
  } else {
    sorted.sort((a, b) => new Date(b.mostRecent).getTime() - new Date(a.mostRecent).getTime());
  }
  return sorted;
}

export default function BuildLensPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [openBuildings, setOpenBuildings] = useState<Set<string>>(new Set());
  const [openLevels, setOpenLevels] = useState<Set<string>>(new Set());
  const [selecting, setSelecting] = useState(false);
  const [selectedLocationIds, setSelectedLocationIds] = useState<Set<string>>(new Set());

  const projectQuery = useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () => getProject(projectId!),
    enabled: Boolean(projectId),
  });

  // getHierarchy() only returns level-anchored locations (locations.level_id
  // IS NOT NULL, per projects.service.ts's getHierarchy() query): a
  // location reached via a floor-plan pin's drawing_id instead never
  // appears here. That's exactly why the "Unassigned" section below exists:
  // any 360° capture whose location doesn't turn up in this tree still gets
  // shown, just not nested under a building/level.
  const hierarchyQuery = useQuery({
    queryKey: projectKeys.hierarchy(projectId),
    queryFn: () => getHierarchy(projectId!),
    enabled: Boolean(projectId),
  });

  // All capture types (360s, standard photos, videos): BuildLens shows a
  // location's full media timeline, not just 360s, per the product decision
  // to make BuildLens the general "watch this location evolve" view rather
  // than a 360-only one.
  const capturesQuery = useQuery({
    queryKey: captureLocationKeys.buildLens(projectId),
    queryFn: () => listAllProjectCaptures(projectId!),
    enabled: Boolean(projectId),
  });

  const [buildingId, setBuildingId] = useState('');
  const [levelId, setLevelId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const captures = useMemo(() => {
    const min = from ? new Date(`${from}T00:00:00`).getTime() : -Infinity;
    const max = to ? new Date(`${to}T23:59:59.999`).getTime() : Infinity;
    return (capturesQuery.data ?? []).filter((c) => {
      const at = new Date(c.capturedAt).getTime();
      return at >= min && at <= max && (!buildingId || c.buildingId === buildingId) && (!levelId || c.levelId === levelId);
    });
  }, [capturesQuery.data, buildingId, levelId, from, to]);
  const filtered = Boolean(buildingId || levelId || from || to);
  // Unassigned captures have no building or floor, so only the date range applies to them.
  const unlinked = useMemo(() => (capturesQuery.data ?? []).filter((c) => !c.locationId), [capturesQuery.data]);
  const [showUnlinked, setShowUnlinked] = useState(false);
  const locationsQuery = useQuery({
    queryKey: captureLocationKeys.cameras(projectId),
    queryFn: () => listCameraLocations(projectId!),
    enabled: Boolean(projectId) && showUnlinked,
  });
  const assignMutation = useMutation({
    mutationFn: (v: { captureId: string; locationId: string }) => updateCapture(projectId!, v.captureId, { locationId: v.locationId }),
    onSuccess: () => {
      for (const key of ['captures', 'camera-locations', 'viewer']) queryClient.invalidateQueries({ queryKey: [key, projectId] });
      queryClient.invalidateQueries({ queryKey: captureLocationKeys.buildLens(projectId) });
    },
  });

  // Per-location capture count/most-recent-date, keyed by locationId.
  // Deliberately separate from getHierarchy()'s own location.captureCount;
  // that field carries no date at all, so it can't drive this page on its
  // own even though it now counts the same thing (every capture type).
  const summaryByLocation = useMemo(() => {
    const map = new Map<string, LocationSummary>();
    for (const c of captures) {
      if (!c.locationId) continue; // unassigned captures have nowhere to timeline
      const existing = map.get(c.locationId);
      const label = c.locationName || [c.buildingName, c.levelName].filter(Boolean).join(' · ') || 'Unnamed location';
      if (!existing) {
        map.set(c.locationId, { locationId: c.locationId, label, count: 1, mostRecent: c.capturedAt });
      } else {
        existing.count += 1;
        if (new Date(c.capturedAt).getTime() > new Date(existing.mostRecent).getTime()) {
          existing.mostRecent = c.capturedAt;
        }
      }
    }
    return map;
  }, [captures]);

  // Every capture id at each location, so bulk-deleting a selection of
  // LOCATIONS can be expressed as the one capture-bulk-delete endpoint
  // already built: deleting every capture at a location is what makes it
  // disappear from this page (it's built entirely from capturesQuery.data),
  // not a separate "delete location" action.
  const captureIdsByLocation = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const c of captures) {
      if (!c.locationId) continue;
      const existing = map.get(c.locationId);
      if (existing) existing.push(c.id); else map.set(c.locationId, [c.id]);
    }
    return map;
  }, [captures]);

  const bulkDeleteMutation = useMutation({
    mutationFn: () => {
      const captureIds = [...selectedLocationIds].flatMap((id) => captureIdsByLocation.get(id) ?? []);
      return bulkDeleteCaptures(projectId!, captureIds);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: captureLocationKeys.buildLens(projectId) });
      // Same captures also render on the Capture Grid and, per location,
      // on BuildLens Timeline -- both cache this data under their own key
      // (see the capture-delete cache-sync fix), so both need invalidating
      // too or they'd keep showing captures this page just deleted.
      queryClient.invalidateQueries({ queryKey: captureKeys.all(projectId) });
      queryClient.invalidateQueries({ queryKey: viewerKeys.all(projectId) });
      setSelectedLocationIds(new Set());
      setSelecting(false);
    },
  });

  function toggleLocationSelected(locationId: string) {
    setSelectedLocationIds((prev) => {
      const next = new Set(prev);
      if (next.has(locationId)) next.delete(locationId); else next.add(locationId);
      return next;
    });
  }

  // Prunes the full building/level hierarchy down to just the buildings ->
  // levels -> locations that actually have a 360° capture, tracking which
  // locationIds got "claimed" this way so the Unassigned section (below)
  // knows which summaries are left over.
  const { prunedBuildings, claimedLocationIds } = useMemo(() => {
    const claimed = new Set<string>();
    const buildings = (hierarchyQuery.data ?? [])
      .map((b: ProjectHierarchy) => {
        const levels = (b.levels ?? [])
          .map((l) => {
            const locations = (l.locations ?? []).filter((loc) => summaryByLocation.has(loc.id));
            locations.forEach((loc) => claimed.add(loc.id));
            return { ...l, locations };
          })
          .filter((l) => l.locations.length > 0);
        return { ...b, levels };
      })
      .filter((b) => b.levels.length > 0);
    return { prunedBuildings: buildings, claimedLocationIds: claimed };
  }, [hierarchyQuery.data, summaryByLocation]);

  const unassigned = useMemo(() => {
    const rows: LocationSummary[] = [];
    for (const [locationId, summary] of summaryByLocation) {
      if (!claimedLocationIds.has(locationId)) rows.push(summary);
    }
    return sortLocations(rows, sortMode);
  }, [summaryByLocation, claimedLocationIds, sortMode]);

  const isLoading = capturesQuery.isLoading || hierarchyQuery.isLoading;
  const isEmpty =
    capturesQuery.isSuccess && hierarchyQuery.isSuccess &&
    prunedBuildings.length === 0 && unassigned.length === 0;

  function toggleBuilding(id: string) {
    setOpenBuildings((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function toggleLevel(id: string) {
    setOpenLevels((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function goToLocation(locationId: string) {
    navigate(`/projects/${projectId}/buildlens/${locationId}`);
  }

  if (!projectId) return null;

  return (
    <>
      <PageHeader
        tabs={<PageTabs label="Reality Capture" tabs={captureTabs(projectId ?? '')} />}
        eyebrow={REALITY_EYEBROW}
        title="Timeline"
        subtitle={projectQuery.data?.name}
        actions={
          <div className="flex items-center gap-2">
            {(!isEmpty || filtered) && !isLoading && (
              <button
                onClick={() => { setSelecting(!selecting); setSelectedLocationIds(new Set()); }}
                className="btn-secondary"
              >
                {selecting ? 'Cancel' : 'Select'}
              </button>
            )}
            <button
              onClick={() => navigate(`/projects/${projectId}/captures?view=map`)}
              className="btn-secondary"
            >
              + Pin a camera location
            </button>
          </div>
        }
      />

      <div className="p-4 sm:p-6 space-y-4 max-w-3xl">
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm text-ink-500">See the project evolve.</p>
          {!isEmpty && !isLoading && (
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs text-ink-500 mr-2 font-medium">Sort</span>
              {(['recent', 'alpha'] as const).map((mode) => (
                <button
                  key={mode}
                  onClick={() => setSortMode(mode)}
                  className={`px-2 py-2 rounded text-xs transition-colors ${
                    sortMode === mode ? 'bg-signal text-on-signal' : 'text-ink-500 hover:text-ink-100 hover:bg-base-700'
                  }`}
                >
                  {mode === 'recent' ? 'Most recent' : 'A to Z'}
                </button>
              ))}
            </div>
          )}
        </div>

        {selecting && selectedLocationIds.size > 0 && (
          <div className="flex items-center gap-2 tick-frame panel px-4 py-2">
            <span className="text-sm font-medium">{selectedLocationIds.size} location{selectedLocationIds.size === 1 ? '' : 's'} selected</span>
            <AnimatedButton animation={aTrash} interaction="hover"
              onClick={async () => {
                const totalCaptures = [...selectedLocationIds].reduce((n, id) => n + (captureIdsByLocation.get(id)?.length ?? 0), 0);
                if (await confirmDialog(`Delete ${totalCaptures} capture(s) across ${selectedLocationIds.size} location(s)? This cannot be undone.`)) bulkDeleteMutation.mutate();
              }}
              disabled={bulkDeleteMutation.isPending}
              className="btn-danger !px-4 !py-2 text-sm ml-auto"
            >
              {bulkDeleteMutation.isPending ? 'Deleting…' : 'Delete selected'}
            </AnimatedButton>
            {bulkDeleteMutation.isError && <span className="text-xs text-danger">{apiErrorMessage(bulkDeleteMutation.error)}</span>}
          </div>
        )}

        {isLoading && (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-16 panel animate-pulse bg-base-700/40" />
            ))}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <SelectField label="Building" value={buildingId} onChange={(e) => { setBuildingId(e.target.value); setLevelId(''); setSelectedLocationIds(new Set()); }}>
            <option value="">All buildings</option>
            {(hierarchyQuery.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </SelectField>
          <SelectField label="Floor" value={levelId} disabled={!buildingId} onChange={(e) => { setLevelId(e.target.value); setSelectedLocationIds(new Set()); }}>
            <option value="">{buildingId ? 'All floors' : 'Pick a building first'}</option>
            {((hierarchyQuery.data ?? []).find((b) => b.id === buildingId)?.levels ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </SelectField>
          <Input label="From" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setSelectedLocationIds(new Set()); }} />
          <Input label="To" type="date" value={to} onChange={(e) => { setTo(e.target.value); setSelectedLocationIds(new Set()); }} />
        </div>

        {(capturesQuery.isError || hierarchyQuery.isError) && (
          <div role="alert" className="panel p-6 text-center space-y-4">
            <p className="text-sm text-danger">The timeline could not be loaded. {apiErrorMessage(capturesQuery.error ?? hierarchyQuery.error)}</p>
            <button className="btn-secondary !py-2" onClick={() => { capturesQuery.refetch(); hierarchyQuery.refetch(); }}>Try again</button>
          </div>
        )}

        {!isLoading && unlinked.length > 0 && (
          <div className="panel tick-frame" data-testid="buildlens-unlinked-note">
            <button aria-expanded={showUnlinked} onClick={() => setShowUnlinked((v) => !v)} className="w-full flex items-center justify-between gap-4 px-4 py-4 text-left">
              <span className="text-sm">
                <span className="font-semibold text-warn">{unlinked.length} {unlinked.length === 1 ? 'capture is' : 'captures are'} not linked to a location</span>
                <span className="block text-xs text-ink-500">{unlinked.length === 1 ? 'It was' : 'They were'} saved without a camera location, so {unlinked.length === 1 ? 'it has' : 'they have'} no place on the timeline.</span>
              </span>
              <span className="text-xs text-blueprint shrink-0">{showUnlinked ? 'Hide' : 'Review and assign'}</span>
            </button>
            {showUnlinked && (
              <ul className="divide-y divide-base-600 border-t border-base-600">
                {unlinked.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-4 px-4 py-2">
                    {c.captureType === 'video'
                      ? <video src={c.thumbnailUrl} preload="metadata" muted className="w-16 h-12 object-cover rounded bg-base-900" />
                      : <img src={c.thumbnailUrl} alt="" className="w-16 h-12 object-cover rounded bg-base-900" />}
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm truncate">{c.title || 'Untitled capture'}</span>
                      <span className="block text-xs text-ink-500">{new Date(c.capturedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}{c.capturedByName ? ` · ${c.capturedByName}` : ''}</span>
                    </span>
                    <Listbox aria-label={`Camera location for ${c.title || 'capture'}`} className="field-input !py-2 !text-xs w-full sm:w-64" value=""
                      onChange={(e) => { if (e.target.value) assignMutation.mutate({ captureId: c.id, locationId: e.target.value }); }}>
                      <option value="">{locationsQuery.data?.length === 0 ? 'No camera locations yet' : 'Assign to…'}</option>
                      {(locationsQuery.data ?? []).map((l) => <option key={l.id} value={l.id}>{cameraLocationLabel(l)}</option>)}
                    </Listbox>
                  </li>
                ))}
              </ul>
            )}
            {assignMutation.isError && <p className="field-error px-4 pb-2">{apiErrorMessage(assignMutation.error)}</p>}
          </div>
        )}
        {isEmpty && (
          <div className="panel p-8 text-center text-sm text-ink-500">
            {filtered ? 'Nothing was captured in this building, floor or date range.' : 'No location has any captures yet. Upload a 360° photo, photo, or video to a location to build its timeline.'}
          </div>
        )}

        {prunedBuildings.length > 0 && (
          <div className="panel tick-frame p-2">
            {prunedBuildings.map((building) => (
              <div key={building.id}>
                <button
                  onClick={() => toggleBuilding(building.id)}
                  className="w-full flex items-center gap-2 px-2 py-2 rounded text-sm hover:bg-base-700 text-left"
                >
                  <Chevron open={openBuildings.has(building.id)} />
                  <BuildingIcon strokeWidth={1.6} className="w-4 h-4 text-blueprint shrink-0" />
                  <span className="font-medium truncate">{building.name}</span>
                </button>

                {openBuildings.has(building.id) && (
                  <div className="ml-4 pl-4 border-l border-base-600 space-y-0 mt-0 mb-2">
                    {building.levels.map((level) => (
                      <div key={level.id}>
                        <button
                          onClick={() => toggleLevel(level.id)}
                          className="w-full flex items-center gap-2 px-2 py-2 rounded text-sm hover:bg-base-700 text-left"
                        >
                          <Chevron open={openLevels.has(level.id)} />
                          <LevelIcon strokeWidth={1.6} className="w-3.5 h-3.5 text-ink-500 shrink-0" />
                          <span className="truncate">{level.name}</span>
                        </button>

                        {openLevels.has(level.id) && (
                          <div className="ml-4 pl-4 border-l border-base-600 space-y-0 mt-0 mb-2">
                            {sortLocations(
                              level.locations.map((loc) => summaryByLocation.get(loc.id)!),
                              sortMode,
                            ).map((loc) => (
                              <LocationRow
                                key={loc.locationId} loc={loc} onClick={() => goToLocation(loc.locationId)}
                                selecting={selecting} checked={selectedLocationIds.has(loc.locationId)} onToggleSelect={toggleLocationSelected}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {unassigned.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 px-2">
              <span className="text-xs text-ink-500 font-medium">Unassigned</span>
              <span className="text-xs text-ink-500" title="Locations reached from a floor-plan pin rather than the building/level hierarchy">
                (not in a building/level)
              </span>
            </div>
            <div className="panel tick-frame overflow-hidden divide-y divide-base-600">
              {unassigned.map((loc) => (
                <LocationRow
                  key={loc.locationId} loc={loc} onClick={() => goToLocation(loc.locationId)} wide
                  selecting={selecting} checked={selectedLocationIds.has(loc.locationId)} onToggleSelect={toggleLocationSelected}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

export function LocationRow({
  loc, onClick, wide, selecting, checked, onToggleSelect,
}: {
  loc: LocationSummary; onClick: () => void; wide?: boolean;
  selecting?: boolean; checked?: boolean; onToggleSelect?: (locationId: string) => void;
}) {
  return (
    <button
      onClick={() => (selecting ? onToggleSelect?.(loc.locationId) : onClick())}
      className={`w-full flex items-center gap-4 text-left transition-colors hover:bg-base-700 rounded ${
        wide ? 'px-4 py-4' : 'px-2 py-2'
      }`}
    >
      {selecting ? (
        // A real <input type="checkbox"> would nest an interactive element
        // inside this already-interactive <button> (invalid HTML); a
        // decorative span styled the same way, same convention already
        // used on every other mobile/list select-mode in this app.
        <span
          aria-hidden="true"
          className={`w-5 h-5 rounded border-2 flex items-center justify-center shrink-0 ${
            checked ? 'bg-blueprint border-blueprint' : 'bg-base-900 border-base-500'
          }`}
        >
          {checked && (
            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 text-white" fill="none" stroke="currentColor" strokeWidth="3">
              <path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </span>
      ) : (
        <TimelineIcon className="w-4 h-4 text-blueprint shrink-0" />
      )}
      <div className="min-w-0 flex-1">
        <div className="text-sm truncate">{loc.label}</div>
        <div className="text-xs text-ink-500 mt-0">
          {loc.count} capture{loc.count === 1 ? '' : 's'} · most recent{' '}
          {new Date(loc.mostRecent).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
        </div>
      </div>
      {!selecting && <ChevronIcon className="w-4 h-4 text-ink-500 shrink-0" />}
    </button>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={`w-3.5 h-3.5 shrink-0 text-ink-500 transition-transform ${open ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function TimelineIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M3 12h4l2-6 4 12 2-6h6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="7" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="17" cy="12" r="1.3" fill="currentColor" stroke="none" />
    </svg>
  );
}
function ChevronIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
