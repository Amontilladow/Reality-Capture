import { AnimatedButton } from '../components/ui/AnimatedIcon';
import aTrash from 'react-useanimations/lib/trash2';
import { confirmDialog } from '../store/confirm.store';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { canManageCadWorkstations } from '@engineeringos/types';
import { useAuthStore } from '../store/auth.store';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../components/layout/PageHeader';
import { StatusBadge } from '../components/ui/Badge';
import type { StatusTone } from '../lib/status-tone';
import { apiErrorMessage } from '../lib/api/client';
import { getProject } from '../lib/api/projects.api';
import { UNIT_USAGE_TYPES } from '../lib/unit-usage-types';
import { loadSavedForm, saveForm } from '../lib/saved-form';
import { detectDrawingFormat, drawingNote, type DrawingFormat } from '../lib/drawing-format';
import {
  DRAWING_TYPES, UNIT_TYPES, UPPERCASE_FACTS, UPPERCASE_META, USAGE_CATEGORY_TYPES, USAGE_TYPES, convertInputProblems,
} from '../lib/bdms-inputs';
import {
  getGisPrepJob, listGisPrepJobs, rerunGisPrepJob, uploadAndCreateGisPrepJob, deleteGisPrepJob, bulkDeleteGisPrepJobs,
  GIS_PREP_MAX_UPLOAD_MB, GIS_PREP_MAX_UPLOAD_BYTES,
  type GisConvertSettings, type GisPrepJob, type GisPrepJobStatus, type GisPrepProfile, type GisPrepSettings,
} from '../lib/api/gis-prep.api';
import { Listbox } from '../components/ui/Listbox';
import { CadQcPanel } from '../components/gis/CadQcPanel';
import { projectKeys } from '../lib/query-keys';

// GIS Preparation (apps/adm-gis-prep as a built-in module). Every result is a
// PRELIMINARY check: nothing on this page may say a drawing is ADM/DRM
// compliant, approved, or passed QC; only the official QC tool and review
// decide that.
const PROVISIONAL = 'PROVISIONAL: NOT ADM-VALIDATED';

const STATUS_TONE: Record<GisPrepJobStatus, StatusTone> = {
  QUEUED: 'neutral', RUNNING: 'progress', READY_FOR_REVIEW: 'info', PREPARED_WITH_WARNINGS: 'warning', BLOCKED: 'danger', FAILED: 'critical',
};
const STATUS_LABEL: Record<GisPrepJobStatus, string> = {
  QUEUED: 'Queued', RUNNING: 'Running', READY_FOR_REVIEW: 'Ready for review', PREPARED_WITH_WARNINGS: 'Prepared with warnings',
  BLOCKED: 'Blocked', FAILED: 'Failed',
};
const ACTIVE: GisPrepJobStatus[] = ['QUEUED', 'RUNNING'];
// The CAD step (DWG + official ADM QC) takes the prepared DXF drawings of a finished run.
const hasPreparedDxf = (job: GisPrepJob) => job.outputs.some(o => /^output\/[^/]+\.dxf$/i.test(o.path));
const gisFinished = (job: GisPrepJob) => !ACTIVE.includes(job.status) && job.status !== 'FAILED';

const CRS_OPTIONS = [
  { value: '', label: 'Unknown (do not guess)' },
  { value: 'EPSG:32640', label: 'WGS 84 / UTM zone 40N (EPSG:32640)' },
  { value: 'EPSG:32639', label: 'WGS 84 / UTM zone 39N (EPSG:32639)' },
];

interface FormState {
  // convert = build a DRM BDMS draft from an architectural floor plan; prepare = check an existing GIS drawing.
  mode: 'convert' | 'prepare';
  unitNumber: string;
  // Building / floor / title facts a floor plan cannot show (conversion). Empty stays empty and is reported.
  facts: Record<string, string>;
  units: 'auto' | 'mm' | 'cm' | 'm';
  profile: GisPrepProfile;
  strict: boolean;
  sourceCrs: string;
  crsConfirmed: boolean;
  unitsConfirmed: boolean;
  categories: string[];
  meta: Record<string, string>;
  controlPoints: string;
}

const INITIAL: FormState = {
  mode: 'convert', unitNumber: '', units: 'auto', facts: {},
  profile: 'bdms_building', strict: true, sourceCrs: '', crsConfirmed: false, unitsConfirmed: false,
  categories: ['plot'], meta: {}, controlPoints: '',
};

// What was typed is kept per project in this browser. Confirmations (coordinate system / transformation, units)
// are never restored: they must be given each time.
const formKey = (projectId: string) => `gis-prep-form:${projectId}`;
// Also never restored: what belongs to ONE drawing (its units, its control points, its wall layers). A leftover wall
// layer from the previous drawing hides the walls of the next one.
const NEVER_RESTORE: Partial<FormState> = { crsConfirmed: false, unitsConfirmed: false, units: 'auto', controlPoints: '' };
const withoutDrawingSpecific = (f: FormState): FormState => ({ ...f, facts: { ...f.facts, wall_layers: '', outline_layer: '' } });

// Values the drawing cannot provide; sent as conversion settings. Code-listed values (usage, drawing type) are
// picked from the BDMS code lists; formats are checked before the job is sent (lib/bdms-inputs).
const FACT_FIELDS = [
  ['floor_height', 'Floor height (m)', '3.6'], ['building_number_of_floors', 'Number of floors (= floor files you submit for this building)', '3'],
  ['building_height', 'Building height (m)', '15'],
  ['building_usage_category', 'Usage category (code list)', 'Commercial'],
  ['building_usage_type', 'Usage type (code list)', 'Single-use Commercial'],
] as const;
// Per-unit values for the unit number given above (UnitDetail); settings key = the spec's attribute name.
const UNIT_FIELDS = [
  ['unit_type', 'Unit type (code list)', 'Residential', 'UnitType'],
  ['unit_classification', 'Unit classification', 'Apartment', 'UnitClassification'],
  ['unit_usage_type', 'Unit usage type (Level 2 or above)', 'Household Living', 'UnitUsageType'],
  ['unit_category', 'Unit category (optional)', '', 'UnitCategory'],
  ['unit_num_bedroom', 'Bedrooms', '2', 'UnitNumBedroom'], ['unit_num_bathroom', 'Bathrooms', '2', 'UnitNumBathroom'],
  ['unit_balconies_area', 'Balconies area, m2 (optional)', '', 'UnitBalconiesArea'],
  ['unit_owner_name', 'Owner name', '', 'UnitOwnerName'], ['unit_owner_nationality', 'Owner nationality', '', 'UnitOwnerNatioanlity'],
  ['unit_owner_passport', 'Owner passport', '', 'UnitOwnerPassport'],
] as const;
const TITLE_FIELDS = [
  ['DeveloperName', 'Developer name', 'MASDAR CITY'], ['BuildingName', 'Building name', ''],
  ['DrawingType', 'Drawing type', 'As Built'], ['DateOfDrawing', 'Date of drawing', '14-JAN-2026'],
] as const;

const CHOICES: Record<string, readonly string[]> = {
  building_usage_category: USAGE_CATEGORY_TYPES, building_usage_type: USAGE_TYPES,
  unit_type: UNIT_TYPES, DrawingType: DRAWING_TYPES,
};
const upper = (on: boolean, value: string) => (on ? value.toUpperCase() : value);

const BDMS_FIELDS = [
  ['zone_name', 'Zone name', 'KHALIFA CITY'], ['sector_number', 'Sector', 'SE45_01'], ['plot_number', 'Plot', 'C8'],
  ['building_number', 'Building', '1'], ['floor_id', 'Floor', 'G, F1, M1, B1'], ['contractor_name', 'Contractor', 'M4 Contracting'],
] as const;
const SDD_FIELDS = [
  ['project_id', 'CDP Project ID', 'P101'], ['submission_date', 'Date (YYYYMMDD)', '20261026'], ['drawing_type', 'AP / MP', 'AP'],
  ['spec_type', 'ADM / DOT', 'ADM'], ['consultant_name', 'Consultant', ''], ['contractor_name', 'Contractor', 'M4 Contracting'],
] as const;

// "x,y E,N" per line (local drawing coordinates -> UTM), as in the desktop tool.
function parseControlPoints(text: string): [[number, number], [number, number]][] {
  return text.split('\n').map(l => l.trim()).filter(Boolean).map((line) => {
    const n = line.split(/[\s,;]+/).map(Number);
    if (n.length !== 4 || n.some(Number.isNaN)) throw new Error(`Control point line "${line}" must have 4 numbers: x y E N`);
    return [[n[0], n[1]], [n[2], n[3]]];
  });
}

function buildSettings(f: FormState): GisPrepSettings | GisConvertSettings {
  const controlPoints = parseControlPoints(f.controlPoints);
  if (f.mode === 'convert') {
    const problems = convertInputProblems(f.meta, f.facts, f.unitNumber);
    if (problems.length) throw new Error(problems.join(' '));
    const metadata = Object.fromEntries(Object.entries(f.meta).map(([k, v]) => [k, upper(UPPERCASE_META.has(k), v.trim())]));
    return {
      mode: 'convert', profile: 'bdms_building', metadata, source_units: f.units,
      single_unit_number: f.unitNumber,
      outline_layer: (f.facts.outline_layer ?? '').trim(),
      wall_layers: (f.facts.wall_layers ?? '').split(/[,;\n]/).map(n => n.trim()).filter(Boolean),
      floor_height: f.facts.floor_height ?? '',
      building_number_of_floors: f.facts.building_number_of_floors ?? '',
      building_height: f.facts.building_height ?? '',
      building_usage_category: f.facts.building_usage_category ?? '',
      building_usage_type: f.facts.building_usage_type ?? '',
      unit_values: Object.fromEntries(UNIT_FIELDS.map(([k, , , tag]) => [tag, (f.facts[k] ?? '').trim()]).filter(([, v]) => v)),
      title_values: Object.fromEntries(TITLE_FIELDS.map(([k]) => [k, upper(UPPERCASE_FACTS.has(k), (f.facts[k] ?? '').trim())])
        .filter(([, v]) => v)),
      crs: { control_points: controlPoints, confirm_transformation: f.crsConfirmed },
    };
  }
  return {
    profile: f.profile,
    strict: f.strict,
    categories: f.profile === 'bdms_building' ? ['building'] : f.categories,
    metadata: f.meta,
    crs: {
      source_crs: f.sourceCrs || null, source_confirmed: f.crsConfirmed,
      ...(controlPoints.length ? { control_points: controlPoints, confirm_transformation: f.crsConfirmed } : {}),
    },
    units_confirmed_metres: f.unitsConfirmed,
  };
}

export default function GisPrepPage() {
  // Workstation administration: company administrators and the technical and BIM team (the API enforces it;
  // this only hides the link).
  const canManageCad = useAuthStore((st) => canManageCadWorkstations(st.user?.companyRole));
  const { projectId } = useParams<{ projectId: string }>();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState>(() => (projectId ? withoutDrawingSpecific(loadSavedForm(formKey(projectId), INITIAL, NEVER_RESTORE)) : INITIAL));
  const [file, setFile] = useState<File | null>(null);
  const [fileFormat, setFileFormat] = useState<DrawingFormat | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  useEffect(() => { if (projectId) saveForm(formKey(projectId), form); }, [projectId, form]);

  const projectQuery = useQuery({ queryKey: projectKeys.detail(projectId), queryFn: () => getProject(projectId!), enabled: Boolean(projectId) });
  const jobsQuery = useQuery({
    queryKey: ['gis-prep-jobs', projectId],
    queryFn: () => listGisPrepJobs(projectId!),
    enabled: Boolean(projectId),
    refetchInterval: (q) => ((q.state.data ?? []).some(j => ACTIVE.includes(j.status)) ? 4000 : false),
  });

  const createMutation = useMutation({
    mutationFn: () => {
      if (!file) throw new Error('Choose a DXF or DWG drawing first.');
      return uploadAndCreateGisPrepJob(projectId!, file, buildSettings(form));
    },
    onSuccess: (job) => {
      setFormError(null);
      setSelectedId(job.id);
      queryClient.invalidateQueries({ queryKey: ['gis-prep-jobs', projectId] });
    },
    onError: (err) => setFormError(err instanceof Error && !('isAxiosError' in err) ? err.message : apiErrorMessage(err)),
  });

  // GIS prep jobs had no delete path at all before this -- the list only
  // ever grew, including every dead re-run and every test upload, with no
  // way to clean any of it up.
  const deleteMutation = useMutation({
    mutationFn: (jobId: string) => deleteGisPrepJob(projectId!, jobId),
    onSuccess: (_data, jobId) => {
      queryClient.invalidateQueries({ queryKey: ['gis-prep-jobs', projectId] });
      setSelectedId((cur) => (cur === jobId ? null : cur));
      setSelectedIds((prev) => { const next = new Set(prev); next.delete(jobId); return next; });
    },
  });
  const bulkDeleteMutation = useMutation({
    mutationFn: () => bulkDeleteGisPrepJobs(projectId!, [...selectedIds]),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['gis-prep-jobs', projectId] });
      if (selectedId && selectedIds.has(selectedId)) setSelectedId(null);
      setSelectedIds(new Set());
      if (result.failed === 0) setSelecting(false);
    },
  });

  function toggleSelected(jobId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(jobId)) next.delete(jobId); else next.add(jobId);
      return next;
    });
  }

  if (!projectId) return null;
  const fields = form.mode === 'convert' || form.profile === 'bdms_building' ? BDMS_FIELDS : SDD_FIELDS;
  const jobs = jobsQuery.data ?? [];

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: projectQuery.data?.name ?? 'Loading…', to: `/projects/${projectId}` }, { label: 'GIS preparation' }]}
        title="GIS preparation"
        subtitle="Prepare DXF/DWG drawings for ADM / DRM GIS submission and run preliminary checks."
        actions={
          <div className="flex flex-wrap gap-2">
            {canManageCad && <Link className="btn-ghost" to={`/projects/${projectId}/cad-workstations`}>CAD workstations</Link>}
            <button
              className="btn-secondary"
              onClick={() => { setSelecting((s) => !s); setSelectedIds(new Set()); }}
            >
              {selecting ? 'Cancel selection' : 'Select jobs'}
            </button>
          </div>
        }
      />
      <div className="p-4 sm:p-6 space-y-4">
        <div className="panel p-4 border border-warn/40 bg-warn/5 text-xs text-ink-100">
          {PROVISIONAL}. These are preliminary checks only. Acceptance is decided by the official ADM/DRM QC tool and review.
          The original drawing is stored unchanged; every change and open decision is listed in the job report.
        </div>

        <div className="panel tick-frame p-4 space-y-4">
          <h2 className="font-display text-base font-bold tracking-tight text-ink-100">New job</h2>
          <div className="flex flex-wrap gap-4 text-xs text-ink-300">
            {([['convert', 'Convert architectural floor plan → DRM BDMS draft'], ['prepare', 'Check an existing GIS drawing']] as const).map(([m, label]) => (
              <label key={m} className="flex items-center gap-2 font-medium">
                <input type="radio" checked={form.mode === m} onChange={() => setForm(f => ({ ...f, mode: m, profile: m === 'convert' ? 'bdms_building' : f.profile }))} />
                {label}
              </label>
            ))}
          </div>
          {form.mode === 'convert' && (
            <p className="text-xs text-ink-500">
              Detects rooms from wall linework, names them from room text, writes Space/Door/Window/Floor features with
              their Detail blocks, and validates the generated draft. Anything the drawing cannot show (units, owners,
              plot, roof, heights) stays empty and is listed; nothing is guessed.
            </p>
          )}
          {form.mode === 'prepare' && <div className="flex flex-wrap gap-4 text-xs text-ink-300">
            {(['bdms_building', 'sdd_planning'] as const).map(p => (
              <label key={p} className="flex items-center gap-2">
                <input type="radio" checked={form.profile === p} onChange={() => setForm(f => ({ ...f, profile: p, meta: {} }))} />
                {p === 'bdms_building' ? 'DRM BDMS 4.1 building floor' : 'ADM SDD planning v1.18.2'}
              </label>
            ))}
          </div>}
          <input
            type="file" accept=".dxf,.dwg" aria-label="Drawing file (DXF or DWG)" className="text-xs text-ink-300"
            onChange={e => {
              const picked = e.target.files?.[0] ?? null;
              setFile(picked);
              setFileFormat(null);
              if (picked) detectDrawingFormat(picked).then(setFileFormat).catch(() => setFileFormat('UNKNOWN'));
            }}
          />
          <p className="text-xs text-ink-500">Maximum {GIS_PREP_MAX_UPLOAD_MB} MB as DXF.</p>
          {file && file.size > GIS_PREP_MAX_UPLOAD_BYTES && (
            <p className="text-xs text-danger" role="alert">
              {(file.size / 1024 / 1024).toFixed(1)} MB is over the {GIS_PREP_MAX_UPLOAD_MB} MB limit. This file will be rejected.
            </p>
          )}
          {file && fileFormat && (() => {
            const note = drawingNote(file.name, file.size, fileFormat);
            return <p className={`text-xs ${note.tone === 'warn' ? 'text-warn' : 'text-ink-500'}`} role="status">{note.text}</p>;
          })()}
          {form.mode === 'prepare' && form.profile === 'sdd_planning' && (
            <div className="flex flex-wrap gap-4 text-xs text-ink-300">
              {['plot', 'roads', 'services'].map(c => (
                <label key={c} className="flex items-center gap-2">
                  <input
                    type="checkbox" checked={form.categories.includes(c)}
                    onChange={e => setForm(f => ({ ...f, categories: e.target.checked ? [...f.categories, c] : f.categories.filter(x => x !== c) }))}
                  />
                  {c[0].toUpperCase() + c.slice(1)}
                </label>
              ))}
            </div>
          )}
          <div className="field-label border-t border-ink-100/10 pt-4">Location and building</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
            {fields.map(([key, label, placeholder]) => (
              <label key={key} className="text-xs text-ink-500 space-y-2">
                <span>{label}</span>
                <input
                  className="field-input text-xs !py-2 placeholder:italic" placeholder={placeholder ? `e.g. ${placeholder}` : undefined} value={form.meta[key] ?? ''}
                  onChange={e => setForm(f => ({
                    ...f, meta: { ...f.meta, [key]: upper(f.mode === 'convert' && UPPERCASE_META.has(key), e.target.value) },
                  }))}
                />
              </label>
            ))}
          </div>
          {form.mode === 'convert' && <div className="field-label border-t border-ink-100/10 pt-4">Building facts, unit and title block</div>}
          {form.mode === 'convert' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 items-end">
              {[...FACT_FIELDS, ...UNIT_FIELDS, ...TITLE_FIELDS].map(([key, label, placeholder]) => (
                <label key={key} className="text-xs text-ink-500 space-y-2">
                  <span>{label}</span>
                  {CHOICES[key] ? (
                    <Listbox aria-label={label}
                      className="field-input text-xs !py-2" value={form.facts[key] ?? ''}
                      onChange={e => setForm(f => ({ ...f, facts: { ...f.facts, [key]: e.target.value } }))}
                    >
                      <option value="">Choose…</option>
                      {CHOICES[key].map(o => <option key={o} value={o}>{o}</option>)}
                    </Listbox>
                  ) : (
                    <input
                      className="field-input text-xs !py-2 placeholder:italic" placeholder={placeholder ? `e.g. ${placeholder}` : undefined} value={form.facts[key] ?? ''}
                      list={key === 'unit_usage_type' ? 'unit-usage-types' : undefined}
                      onChange={e => setForm(f => ({ ...f, facts: { ...f.facts, [key]: upper(UPPERCASE_FACTS.has(key), e.target.value) } }))}
                    />
                  )}
                </label>
              ))}
              <datalist id="unit-usage-types">{UNIT_USAGE_TYPES.map(t => <option key={t} value={t} />)}</datalist>
            </div>
          )}
          <div className="field-label border-t border-ink-100/10 pt-4">Drawing setup</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-end">
            {form.mode === 'prepare' && <label className="text-xs text-ink-500 space-y-2">
              <span>Source coordinate system</span>
              <Listbox aria-label="Source CRS" className="field-input text-xs !py-2" value={form.sourceCrs} onChange={e => setForm(f => ({ ...f, sourceCrs: e.target.value }))}>
                {CRS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Listbox>
            </label>}
            {form.mode === 'convert' && (
              <label className="text-xs text-ink-500 space-y-2">
                <span>Drawing units</span>
                <Listbox aria-label="Units" className="field-input text-xs !py-2" value={form.units} onChange={e => setForm(f => ({ ...f, units: e.target.value as FormState['units'] }))}>
                  <option value="auto">From the drawing ($INSUNITS)</option>
                  <option value="mm">Millimetres</option><option value="cm">Centimetres</option><option value="m">Metres</option>
                </Listbox>
              </label>
            )}
            {form.mode === 'convert' && (
              <label className="text-xs text-ink-500 space-y-2">
                <span>Wall layers (only if the walls are not found; names, * allowed)</span>
                <input className="field-input text-xs !py-2 placeholder:italic" placeholder="e.g. A-ARCH-KEYPLAN" value={form.facts.wall_layers ?? ''}
                  onChange={e => setForm(f => ({ ...f, facts: { ...f.facts, wall_layers: e.target.value } }))} />
              </label>
            )}
            {form.mode === 'convert' && (
              <label className="text-xs text-ink-500 space-y-2">
                <span>Building outline layer (only if the exterior is not closed linework; one closed polyline)</span>
                <input className="field-input text-xs !py-2 placeholder:italic" placeholder="e.g. BUILDING_OUTLINE" value={form.facts.outline_layer ?? ''}
                  onChange={e => setForm(f => ({ ...f, facts: { ...f.facts, outline_layer: e.target.value } }))} />
              </label>
            )}
            {form.mode === 'convert' && (
              <label className="text-xs text-ink-500 space-y-2">
                <span>Unit number (whole floor is one unit), required for the QC links</span>
                <input className="field-input text-xs !py-2" value={form.unitNumber} onChange={e => setForm(f => ({ ...f, unitNumber: e.target.value }))} />
              </label>
            )}
            <label className="text-xs text-ink-500 space-y-2">
              <span>Control points (optional, one per line: x y E N; x y in drawing units)</span>
              <textarea
                className="field-input text-xs !py-2 font-mono" rows={2} value={form.controlPoints}
                onChange={e => setForm(f => ({ ...f, controlPoints: e.target.value }))}
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-4 text-xs text-ink-300">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={form.crsConfirmed} onChange={e => setForm(f => ({ ...f, crsConfirmed: e.target.checked }))} />
              {form.mode === 'convert' ? 'I confirm the control-point transformation' : <>I confirm the coordinate system{form.controlPoints.trim() ? ' and the control-point transformation' : ''}</>}
            </label>
            {form.mode === 'prepare' && <>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={form.unitsConfirmed} onChange={e => setForm(f => ({ ...f, unitsConfirmed: e.target.checked }))} />
                Units confirmed (metres)
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={form.strict} onChange={e => setForm(f => ({ ...f, strict: e.target.checked }))} />
                Strict mode (any warning or open decision blocks)
              </label>
            </>}
          </div>
          {formError && <p className="text-xs text-danger">{formError}</p>}
          <button
            className="btn-primary"
            disabled={createMutation.isPending || (!!file && file.size > GIS_PREP_MAX_UPLOAD_BYTES)}
            onClick={() => createMutation.mutate()}
          >
            {createMutation.isPending ? 'Uploading…' : form.mode === 'convert' ? 'Convert to GIS draft' : 'Prepare for GIS'}
          </button>
        </div>

        {jobsQuery.isError && <div className="panel p-4 text-sm text-danger">{apiErrorMessage(jobsQuery.error)}</div>}

        {selecting && selectedIds.size > 0 && (
          <div className="panel p-4 flex items-center justify-between gap-4 flex-wrap">
            <span className="text-sm text-ink-300">{selectedIds.size} job{selectedIds.size === 1 ? '' : 's'} selected</span>
            <div className="flex items-center gap-2">
              {bulkDeleteMutation.isError && <span className="text-xs text-danger">{apiErrorMessage(bulkDeleteMutation.error)}</span>}
              <AnimatedButton animation={aTrash} interaction="hover"
                className="btn-secondary !text-danger !px-4 !py-2"
                disabled={bulkDeleteMutation.isPending}
                onClick={async () => {
                  if (await confirmDialog(`Delete ${selectedIds.size} GIS preparation job${selectedIds.size === 1 ? '' : 's'}? This cannot be undone.`)) bulkDeleteMutation.mutate();
                }}
              >
                {bulkDeleteMutation.isPending ? 'Deleting…' : 'Delete selected'}
              </AnimatedButton>
            </div>
          </div>
        )}

        <div className="panel tick-frame overflow-x-auto" tabIndex={0}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-ink-500 border-b border-base-600">
                {selecting && <th className="px-4 py-2 font-medium w-8"><span className="sr-only">Select</span></th>}
                <th className="px-4 py-2 font-medium">Drawing</th>
                <th className="px-4 py-2 font-medium">Profile</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Errors / warnings / decisions</th>
                <th className="px-4 py-2 font-medium">Created</th>
                <th className="px-4 py-2 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {jobs.map(j => (
                <tr
                  key={j.id}
                  onClick={() => (selecting ? toggleSelected(j.id) : setSelectedId(j.id))}
                  className={`border-b border-base-700/60 last:border-0 cursor-pointer hover:bg-base-700 ${selectedId === j.id ? 'bg-base-800/60' : ''}`}
                >
                  {selecting && (
                    <td className="px-4 py-2">
                      <input
                        type="checkbox" checked={selectedIds.has(j.id)} onChange={() => toggleSelected(j.id)}
                        onClick={(e) => e.stopPropagation()} aria-label={`Select ${j.sourceFilename}`}
                      />
                    </td>
                  )}
                  <td className="px-4 py-2 text-ink-100">{j.sourceFilename}{j.parentJobId && <span className="text-xs text-ink-500"> · re-run</span>}</td>
                  <td className="px-4 py-2 text-ink-300 whitespace-nowrap">{j.profile}</td>
                  <td className="px-4 py-2"><StatusBadge tone={STATUS_TONE[j.status]} label={STATUS_LABEL[j.status]} dot /></td>
                  <td className="px-4 py-2 text-ink-300 whitespace-nowrap">{j.counts ? `${j.counts.errors} / ${j.counts.warnings} / ${j.counts.openDecisions}` : '—'}</td>
                  <td className="px-4 py-2 text-ink-500 whitespace-nowrap">{new Date(j.createdAt).toLocaleString()}</td>
                  <td className="px-4 py-2 text-right">
                    <AnimatedButton animation={aTrash} interaction="hover"
                      className="btn-ghost !text-danger !px-2 !py-2 text-xs"
                      disabled={deleteMutation.isPending}
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (await confirmDialog(`Delete the GIS preparation job for "${j.sourceFilename}"? This cannot be undone.`)) deleteMutation.mutate(j.id);
                      }}
                    >
                      Delete
                    </AnimatedButton>
                  </td>
                </tr>
              ))}
              {!jobsQuery.isLoading && jobs.length === 0 && (
                <tr><td colSpan={selecting ? 7 : 6} className="px-4 py-10 text-center text-ink-500">No GIS preparation jobs yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {deleteMutation.isError && <p className="text-xs text-danger">{apiErrorMessage(deleteMutation.error)}</p>}

        {selectedId && <JobDetail projectId={projectId} jobId={selectedId} onRerun={setSelectedId} />}
      </div>
    </>
  );
}

interface ReportFinding { rule_id: string; severity: string; message: string; action: string; handle?: string | null; layer?: string | null; blocking?: boolean }
interface ReportDecision { source_layer: string; entity_count: number; suggestions: string[] }
interface QcSummaryRow { qc_error: string; count: number; layers: string[] }

function JobDetail({ projectId, jobId, onRerun }: { projectId: string; jobId: string; onRerun: (id: string) => void }) {
  const queryClient = useQueryClient();
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const jobQuery = useQuery({
    queryKey: ['gis-prep-job', projectId, jobId],
    queryFn: () => getGisPrepJob(projectId, jobId),
    refetchInterval: (q) => (q.state.data && ACTIVE.includes(q.state.data.status) ? 4000 : false),
  });
  const rerun = useMutation({
    mutationFn: (job: GisPrepJob) => {
      const chosen = Object.fromEntries(Object.entries(mapping).filter(([, v]) => v.trim()));
      const settings = job.settings as GisPrepSettings;
      return rerunGisPrepJob(projectId, job.id, { ...settings, layer_mapping: { ...(settings.layer_mapping ?? {}), ...chosen } });
    },
    onSuccess: (job) => {
      setMapping({});
      queryClient.invalidateQueries({ queryKey: ['gis-prep-jobs', projectId] });
      onRerun(job.id);
    },
  });

  if (jobQuery.data?.report && (jobQuery.data.report as { kind?: string }).kind === 'conversion') {
    return <ConversionDetail projectId={projectId} job={jobQuery.data} onRerun={onRerun} />;
  }
  if (jobQuery.isLoading) return <div className="panel p-6 text-sm text-ink-500">Loading job…</div>;
  if (jobQuery.isError || !jobQuery.data) return <div className="panel p-6 text-sm text-danger">{apiErrorMessage(jobQuery.error)}</div>;
  const job = jobQuery.data;
  const report = job.report as undefined | {
    findings?: ReportFinding[]; qc_style_summary?: QcSummaryRow[]; review_queue?: { unresolved_layers?: ReportDecision[] };
  };
  const findings = (report?.findings ?? []).filter(f => f.severity !== 'INFO');
  const unresolved = report?.review_queue?.unresolved_layers ?? [];
  const downloads = job.outputs.filter(o => o.path.startsWith('output/') || o.path === 'qc_report.html');

  return (
    <div className="panel tick-frame p-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-ink-100">{job.sourceFilename}</span>
        <StatusBadge tone={STATUS_TONE[job.status]} label={STATUS_LABEL[job.status]} dot />
        <span className="text-xs text-ink-500">{PROVISIONAL} · Official QC: not yet performed</span>
      </div>
      {job.statusLabel && <p className="text-xs text-ink-300">Tool status: {job.statusLabel}</p>}
      {job.errorMessage && <p className="text-xs text-danger">{job.errorMessage}</p>}

      {downloads.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {job.packageUrl && <a className="btn-secondary !px-4 !py-2 " href={job.packageUrl}>Download full package (.zip)</a>}
          {downloads.map(o => <a key={o.path} className="btn-ghost !px-4 !py-2 " href={o.url} target="_blank" rel="noreferrer">{o.path.replace(/^output\//, '')}</a>)}
        </div>
      )}

      {(report?.qc_style_summary ?? []).length > 0 && (
        <div>
          <div className="text-xs font-medium text-ink-300 mb-2">Summary in official QC terms</div>
          <table className="w-full text-xs">
            <tbody>
              {report!.qc_style_summary!.map(r => (
                <tr key={r.qc_error} className="border-b border-base-700/60 last:border-0">
                  <td className="py-2 pr-4 text-ink-100">{r.qc_error}</td>
                  <td className="py-2 pr-4 text-ink-300">{r.count}</td>
                  <td className="py-2 text-ink-500">{r.layers.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {unresolved.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-medium text-ink-300">Layer mapping decisions ({unresolved.length} unresolved). The tool never decides these for you.</div>
          {unresolved.map(d => (
            <div key={d.source_layer} className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono text-ink-100 w-56 truncate" title={d.source_layer}>{d.source_layer}</span>
              <span className="text-ink-500">{d.entity_count} entities →</span>
              <input
                className="field-input w-48 text-xs !py-2" list={`sugg-${d.source_layer}`} placeholder="ADM layer or __exclude__"
                value={mapping[d.source_layer] ?? ''} onChange={e => setMapping(m => ({ ...m, [d.source_layer]: e.target.value }))}
              />
              <datalist id={`sugg-${d.source_layer}`}>
                {[...d.suggestions, '__exclude__'].map(s => <option key={s} value={s} />)}
              </datalist>
            </div>
          ))}
        </div>
      )}
      {!ACTIVE.includes(job.status) && (
        <button className="btn-secondary !px-4 !py-2 " disabled={rerun.isPending} onClick={() => rerun.mutate(job)}>
          {rerun.isPending ? 'Queuing…' : 'Re-run with these decisions'}
        </button>
      )}
      {rerun.isError && <p className="text-xs text-danger">{apiErrorMessage(rerun.error)}</p>}

      {findings.length > 0 && (
        <div>
          <div className="text-xs font-medium text-ink-300 mb-2">Findings ({findings.length}, blocking first)</div>
          <ul className="space-y-2 max-h-96 overflow-y-auto text-xs">
            {findings.slice(0, 300).map((f, i) => (
              <li key={i} className="border-b border-base-700/60 pb-2">
                <span className={f.severity === 'ERROR' ? 'text-danger' : 'text-warn'}>{f.severity}</span>{' '}
                <span className="font-mono text-ink-500">{f.rule_id}</span>{' '}
                {f.layer && <span className="text-ink-500">{f.layer} </span>}
                {f.handle && <span className="font-mono text-ink-500">#{f.handle} </span>}
                <span className="text-ink-100">{f.message}</span>
                <span className="text-ink-500"> · Next: {f.action}</span>
              </li>
            ))}
          </ul>
          {findings.length > 300 && <p className="text-xs text-ink-500 mt-2">Showing 300 of {findings.length}; the full list is in qc_report.html.</p>}
        </div>
      )}
      <CadQcPanel projectId={projectId} gisJobId={job.id} gisFinished={gisFinished(job)} hasPreparedDxf={hasPreparedDxf(job)} />
    </div>
  );
}

interface ConvFeature {
  id: string; layer: string; status: string; reasons: string[];
  attributes: Record<string, { value: string; provenance: string; note: string }>;
}
interface ConversionReport {
  kind: 'conversion'; status: string; blockers: string[]; identifiers_missing?: string[];
  result: Record<string, string | number>;
  features: ConvFeature[]; missing_mandatory: { feature: string; tag: string; note: string }[];
  georeferencing: { status: string; messages: string[] };
}

const FEATURE_TONE: Record<string, StatusTone> = {
  AUTO_GENERATED_HIGH_CONFIDENCE: 'success', GENERATED_REQUIRES_REVIEW: 'warning', UNRESOLVED: 'danger',
  NOT_GENERATED: 'neutral', USER_ACCEPTED: 'info', USER_REJECTED: 'neutral',
};

// Conversion result: what was generated, what needs review, what is missing. Review decisions (accept / reject)
// are sent back as feature_decisions on a re-run of the same untouched original.
function ConversionDetail({ projectId, job, onRerun }: { projectId: string; job: GisPrepJob; onRerun: (id: string) => void }) {
  const queryClient = useQueryClient();
  const report = job.report as unknown as ConversionReport;
  const [decisions, setDecisions] = useState<Record<string, 'accept' | 'reject'>>({});
  const rerun = useMutation({
    mutationFn: () => {
      const settings = job.settings as GisConvertSettings;
      const merged = { ...(settings.feature_decisions ?? {}) };
      for (const [id, action] of Object.entries(decisions)) merged[id] = { action };
      return rerunGisPrepJob(projectId, job.id, { ...settings, feature_decisions: merged });
    },
    onSuccess: (j) => { setDecisions({}); queryClient.invalidateQueries({ queryKey: ['gis-prep-jobs', projectId] }); onRerun(j.id); },
  });
  const review = report.features.filter(f => f.status === 'GENERATED_REQUIRES_REVIEW' || f.status === 'UNRESOLVED');
  const preview = job.outputs.find(o => o.path === 'preview.svg');
  const downloads = job.outputs.filter(o => o.path.startsWith('output/') || o.path === 'conversion_report.html');
  return (
    <div className="panel tick-frame p-4 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-ink-100">{job.sourceFilename}</span>
        <StatusBadge tone={STATUS_TONE[job.status]} label={STATUS_LABEL[job.status]} dot />
        <span className="text-xs text-ink-500">{PROVISIONAL} · DRAFT for engineer review · Official QC: not yet performed</span>
      </div>
      <p className="text-xs text-ink-300">{report.status}</p>
      {report.blockers.map(b => <p key={b} className="text-xs text-danger">{b}</p>)}
      {(report.identifiers_missing ?? []).length > 0 && (
        <p className="text-xs text-danger">Blocked until provided (never guessed): {report.identifiers_missing!.join(', ')}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {job.packageUrl && <a className="btn-secondary !px-4 !py-2 " href={job.packageUrl}>Download full package (.zip)</a>}
        {downloads.map(o => <a key={o.path} className="btn-ghost !px-4 !py-2 " href={o.url} target="_blank" rel="noreferrer">{o.path.replace(/^output\//, '')}</a>)}
      </div>
      <table className="text-xs">
        <tbody>
          {Object.entries(report.result).map(([k, v]) => (
            <tr key={k} className="border-b border-base-700/60 last:border-0"><td className="py-2 pr-4 text-ink-500 whitespace-pre">{k}</td><td className="py-2 text-ink-100">{String(v)}</td></tr>
          ))}
        </tbody>
      </table>
      {preview?.url && <img src={preview.url} alt="Generated features preview" className="w-full bg-white rounded" />}
      <div className="text-xs text-ink-300">Georeferencing: {report.georeferencing.status}: {report.georeferencing.messages.join(' ')}</div>
      {review.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-medium text-ink-300">Items requiring review ({review.length})</div>
          {review.map(f => (
            <div key={f.id} className="flex flex-wrap items-start gap-2 text-xs border-b border-base-700/60 pb-2">
              <StatusBadge tone={FEATURE_TONE[f.status] ?? 'neutral'} label={f.status === 'UNRESOLVED' ? 'Unresolved' : 'Review'} />
              <span className="font-mono text-ink-100">{f.id}</span>
              <span className="text-ink-500">{f.layer}{f.attributes.SPACEUSAGE?.value ? ` · ${f.attributes.SPACEUSAGE.value}` : ''}</span>
              <span className="text-ink-300 flex-1 min-w-[16rem]">{f.reasons.join(' · ')}</span>
              {f.status === 'GENERATED_REQUIRES_REVIEW' && (
                <span className="flex gap-2">
                  {(['accept', 'reject'] as const).map(a => (
                    <label key={a} className="flex items-center gap-2">
                      <input type="radio" name={`dec-${f.id}`} checked={decisions[f.id] === a} onChange={() => setDecisions(d => ({ ...d, [f.id]: a }))} />{a}
                    </label>
                  ))}
                </span>
              )}
            </div>
          ))}
          <button className="btn-secondary !px-4 !py-2 " disabled={rerun.isPending || Object.keys(decisions).length === 0} onClick={() => rerun.mutate()}>
            {rerun.isPending ? 'Queuing…' : 'Re-run with these decisions'}
          </button>
          {rerun.isError && <p className="text-xs text-danger">{apiErrorMessage(rerun.error)}</p>}
        </div>
      )}
      {report.missing_mandatory.length > 0 && (
        <div className="text-xs">
          <div className="font-medium text-ink-300 mb-2">Mandatory values the drawing cannot provide ({report.missing_mandatory.length})</div>
          <ul className="list-disc pl-6 text-ink-500 max-h-48 overflow-y-auto">
            {report.missing_mandatory.map((m, i) => <li key={i}>{m.feature}: {m.tag}{m.note ? `: ${m.note}` : ''}</li>)}
          </ul>
        </div>
      )}
      <CadQcPanel projectId={projectId} gisJobId={job.id} gisFinished={gisFinished(job)} hasPreparedDxf={hasPreparedDxf(job)} />
    </div>
  );
}
