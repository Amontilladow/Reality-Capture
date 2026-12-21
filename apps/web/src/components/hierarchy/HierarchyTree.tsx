import { useState } from 'react';
import type { ProjectPhase } from '@engineeringos/types';
import type { ProjectHierarchy } from '../../lib/api/projects.api';
import { PhaseEditor } from '../projects/PhaseEditor';
import { BuildingIcon, LevelIcon, PlusIcon } from '../ui/icons';

export function HierarchyTree({
  buildings,
  selectedLocationId,
  onSelectLocation,
  onAddLevel,
  onAddLocation,
  onSetBuildingPhase,
  buildingPhaseSaving,
  onDeleteBuilding,
}: {
  buildings: ProjectHierarchy[];
  selectedLocationId?: string;
  onSelectLocation: (locationId: string, locationName: string) => void;
  onAddLevel?: (buildingId: string) => void;
  onAddLocation?: (buildingId: string, levelId: string) => void;
  onSetBuildingPhase?: (buildingId: string, phase: ProjectPhase | '') => void;
  buildingPhaseSaving?: boolean;
  onDeleteBuilding?: (buildingId: string, buildingName: string) => void;
}) {
  const [openBuildings, setOpenBuildings] = useState<Set<string>>(new Set(buildings.map((b) => b.id)));
  const [openLevels, setOpenLevels] = useState<Set<string>>(new Set());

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

  if (buildings.length === 0) {
    return <div className="text-sm text-ink-500 px-2 py-4">No buildings added yet.</div>;
  }

  return (
    <div className="space-y-2">
      {buildings.map((building) => (
        <div key={building.id}>
          <div className="flex items-center group">
            <button
              onClick={() => toggleBuilding(building.id)}
              className="flex-1 flex items-center gap-2 px-2 py-2 rounded text-sm hover:bg-base-700 text-left min-w-0"
            >
              <Chevron open={openBuildings.has(building.id)} />
              <BuildingIcon strokeWidth={1.6} className="w-4 h-4 text-blueprint shrink-0" />
              <span className="font-medium truncate">{building.name}</span>
            </button>
            {onAddLevel && (
              <button
                onClick={() => onAddLevel(building.id)}
                className="opacity-0 group-hover:opacity-100 text-ink-500 hover:text-blueprint px-2 transition-opacity"
                title="Add level"
              >
                <PlusIcon className="w-3.5 h-3.5" />
              </button>
            )}
            {onDeleteBuilding && (
              <button
                onClick={() => onDeleteBuilding(building.id, building.name)}
                className="text-ink-500 hover:text-red-400 px-2 py-2 text-xs"
                aria-label={`Delete building ${building.name}`}
                title="Delete building"
              >
                Delete
              </button>
            )}
          </div>

          {onSetBuildingPhase && (
            <div className="ml-6 mb-2">
              <PhaseEditor
                phase={building.phase}
                onSave={(phase) => onSetBuildingPhase(building.id, phase)}
                saving={buildingPhaseSaving}
              />
            </div>
          )}

          {openBuildings.has(building.id) && (
            <div className="ml-4 pl-4 border-l border-base-600 space-y-2 mt-0">
              {(building.levels ?? []).length === 0 && (
                <div className="text-xs text-ink-500 px-2 py-2">No levels yet</div>
              )}
              {(building.levels ?? []).map((level) => (
                <div key={level.id}>
                  <div className="flex items-center group">
                    <button
                      onClick={() => toggleLevel(level.id)}
                      className="flex-1 flex items-center gap-2 px-2 py-2 rounded text-sm hover:bg-base-700 text-left min-w-0"
                    >
                      <Chevron open={openLevels.has(level.id)} />
                      <LevelIcon strokeWidth={1.6} className="w-3.5 h-3.5 text-ink-500 shrink-0" />
                      <span className="truncate">{level.name}</span>
                    </button>
                    {onAddLocation && (
                      <button
                        onClick={() => onAddLocation(building.id, level.id)}
                        className="opacity-0 group-hover:opacity-100 text-ink-500 hover:text-blueprint px-2 transition-opacity"
                        title="Add location"
                      >
                        <PlusIcon className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {openLevels.has(level.id) && (
                    <div className="ml-4 pl-4 border-l border-base-600 space-y-0 mt-0">
                      {(level.locations ?? []).length === 0 && (
                        <div className="text-xs text-ink-500 px-2 py-2">No locations yet</div>
                      )}
                      {(level.locations ?? []).map((location) => (
                        <button
                          key={location.id}
                          onClick={() => onSelectLocation(location.id, location.name)}
                          className={`w-full flex items-center justify-between gap-2 px-2 py-2 rounded text-sm text-left transition-colors ${
                            selectedLocationId === location.id
                              ? 'bg-signal text-on-signal'
                              : 'text-ink-300 hover:bg-base-700 hover:text-ink-100'
                          }`}
                        >
                          <span className="truncate">{location.name}</span>
                          {(location.captureCount ?? 0) > 0 && (
                            <span className="text-xs font-mono text-ink-500 shrink-0">
                              {location.captureCount}
                            </span>
                          )}
                        </button>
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
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg aria-hidden="true"
      viewBox="0 0 24 24"
      className={`w-3.5 h-3.5 shrink-0 text-ink-500 transition-transform ${open ? 'rotate-90' : ''}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
