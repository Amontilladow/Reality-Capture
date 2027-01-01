import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../components/layout/PageHeader';
import { PageTabs, captureTabs } from '../../components/layout/PageTabs';
import { BimViewer, type BimMarker, type BimViewerHandle, type PickedPoint } from '../../components/bim-viewer/BimViewer';
import { ThreeJsViewer } from '../../components/viewer/ThreeJsViewer';
import { ImageLoupe } from '../../components/viewer/ImageLoupe';
import { SiteVideo } from '../../components/viewer/SiteVideo';
import { CameraDetails } from '../../components/reality/CameraDetails';
import { PlaceCameraPanel } from '../../components/reality/PlaceCameraPanel';
import { SurveyControlPanel, emptySurveyRows, type SurveyRow } from '../../components/reality/SurveyControlPanel';
import { IssueFormModal } from '../../components/issues/IssueFormModal';
import { uploadIssueScreenshot } from '../../lib/api/issues.api';
import { residuals, unresolved } from '../../lib/registrationAids';
import { RegistrationPanel, type DraftPoint } from '../../components/reality/RegistrationPanel';
import type { FloorLevel } from '../../lib/floorDatum';
import { SelectField } from '../../components/ui/Field';
import { Listbox } from '../../components/ui/Listbox';
import { getElementByGuid, getElementStatusMap, getModelViewerData, listBimModels } from '../../lib/api/bim.api';
import { getCapture, listCameraLocations, listCaptures } from '../../lib/api/captures.api';
import { getAlignment, getIssueLinks, savePose } from '../../lib/api/reality.api';
import { getAssignableMembers, getHierarchy, getProject } from '../../lib/api/projects.api';
import { useAuthStore } from '../../store/auth.store';
import { SECTION_7_VIEW_ONLY_COMPANY_ROLES } from '@engineeringos/types';
import { apiErrorMessage } from '../../lib/api/client';
import { useScopedState } from '../../lib/hooks/use-scoped-state';
import { projectKeys, bimModelKeys, captureKeys, bimKeys, captureLocationKeys, realityKeys } from '../../lib/query-keys';
import { cameraLocationLabel } from '../../lib/camera-locations';
import {
  REALITY_EYEBROW, SOURCE_LABEL, compareOffset, directionTo, disciplineOf, locateStation, modelHeading, nearestStation, panoLon, registrationFor, yawOffsetFromPlan,
  type DisciplineGroup, type Vec3,
} from '../../lib/reality';

const DATE = { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' } as const;
const TYPE: Record<string, string> = { photo_360: '360°', photo_standard: 'Photo', video: 'Video' };
const GROUPS: DisciplineGroup[] = ['Architecture', 'Structure', 'MEP', 'Other'];

export default function RealityPage() {
  const { projectId = '' } = useParams<{ projectId: string }>();
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  // Chairman, GM and Operations Manager view alignment but cannot change it (the API refuses them too).
  const companyRole = useAuthStore((s) => s.user?.companyRole);
  const canAlign = !companyRole || !SECTION_7_VIEW_ONLY_COMPANY_ROLES.includes(companyRole);
  const setParam = useCallback((key: string, value: string | null) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value); else next.delete(key);
      if (key === 'location') next.delete('capture');
      return next;
    }, { replace: true });
  }, [setParams]);

  const project = useQuery({ queryKey: projectKeys.detail(projectId), queryFn: () => getProject(projectId), enabled: Boolean(projectId) });
  const models = useQuery({ queryKey: bimModelKeys.list(projectId), queryFn: () => listBimModels(projectId), enabled: Boolean(projectId) });
  const ready = useMemo(() => (models.data ?? []).filter((m) => m.status === 'ready' && m.viewable !== false), [models.data]);
  const modelId = ready.find((m) => m.id === params.get('model'))?.id ?? ready[0]?.id ?? '';

  const viewerData = useQuery({ queryKey: bimKeys.viewerData(projectId, modelId), queryFn: () => getModelViewerData(projectId, modelId), enabled: Boolean(modelId), staleTime: 30 * 60_000 });
  const elements = useQuery({ queryKey: ['bim-status-map', projectId, modelId], queryFn: () => getElementStatusMap(projectId, modelId), enabled: Boolean(modelId) });
  const alignment = useQuery({ queryKey: realityKeys.alignment(projectId, modelId), queryFn: () => getAlignment(projectId, modelId), enabled: Boolean(modelId) });
  const locations = useQuery({ queryKey: captureLocationKeys.cameras(projectId), queryFn: () => listCameraLocations(projectId), enabled: Boolean(projectId) });
  const issues = useQuery({ queryKey: ['reality-issue-links', projectId], queryFn: () => getIssueLinks(projectId), enabled: Boolean(projectId) });

  const registrations = useMemo(() => alignment.data?.registrations ?? [], [alignment.data]);
  const stations = useMemo(
    () => (locations.data ?? []).flatMap((l) => {
      const at = locateStation(l, registrations, { rootModelId: alignment.data?.rootModelId, survey: alignment.data?.survey });
      return at ? [{ id: l.id, position: at.position, source: at.source, label: cameraLocationLabel(l) }] : [];
    }),
    [locations.data, registrations, alignment.data],
  );
  const stationId = params.get('location') ?? (locations.data ?? []).find((l) => l.captureCount > 0)?.id ?? locations.data?.[0]?.id ?? '';
  const station = (locations.data ?? []).find((l) => l.id === stationId);
  const located = stations.find((s) => s.id === stationId);
  const position = located?.position;
  // Camera points that hold captures, in list order, for Previous and Next.
  const visited = (locations.data ?? []).filter((l) => l.captureCount > 0);
  const at = visited.findIndex((l) => l.id === stationId);
  const registration = registrationFor(station, registrations);

  const stationCaptures = useQuery({
    queryKey: captureKeys.station(projectId, stationId),
    queryFn: () => listCaptures(projectId, { locationId: stationId, perPage: 100 }),
    enabled: Boolean(projectId && stationId),
  });
  const captures = useMemo(() => [...(stationCaptures.data?.data ?? [])].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt)), [stationCaptures.data]);
  const wanted = params.get('capture');
  // An evidence photo without a camera location can still be opened from its issue.
  const loose = useQuery({
    queryKey: captureKeys.one(projectId, wanted),
    queryFn: () => getCapture(projectId, wanted!),
    enabled: Boolean(wanted) && stationCaptures.isSuccess && !captures.some((c) => c.id === wanted),
  });
  const capture = captures.find((c) => c.id === wanted)
    ?? (loose.data && loose.data.id === wanted ? loose.data : undefined)
    ?? captures.find((c) => c.captureType === 'photo_360') ?? captures[0];
  const captureUrl = capture?.previewUrl ?? capture?.thumbnailUrl;
  const is360 = capture?.captureType === 'photo_360';

  // ── Synchronisation ────────────────────────────────────────────────────
  const bim = useRef<BimViewerHandle>(null);
  const [modelReady, setModelReady] = useState(false);
  const pano = useRef({ lon: 0, lat: 0, fov: 75 });
  const [panoView, setPanoView] = useState<{ lon: number; lat: number; fov?: number } | undefined>();
  const [linked, setLinked] = useState(true);
  // An alignment made against the model wins over a direction set on the plan.
  const yawOffset = alignment.data?.poses.find((p) => p.captureId === capture?.id)?.yawOffsetDeg
    ?? yawOffsetFromPlan(registration, capture?.planHeadingDeg);
  const aligned = Boolean(position && is360 && yawOffset !== undefined);
  const [registering, setRegistering] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [surveying, setSurveying] = useState(false);
  const [details, setDetails] = useState(false);

  useEffect(() => { setModelReady(false); }, [viewerData.data?.fragmentsUrl]);
  useEffect(() => { pano.current = { lon: 0, lat: 0, fov: 75 }; setPanoView({ lon: 0, lat: 0, fov: 75 }); }, [capture?.id]);

  const standAtStation = useCallback(() => {
    if (!position) return;
    const heading = yawOffset !== undefined && is360 ? modelHeading(pano.current.lon, yawOffset) : 0;
    bim.current?.lookFrom(position, heading, yawOffset !== undefined ? pano.current.lat : 0, pano.current.fov);
  }, [position, yawOffset, is360]);

  useEffect(() => {
    if (!modelReady || !linked || registering) return;
    standAtStation();
    // Re-run when the station or capture changes, not on every new position object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelReady, linked, registering, stationId, capture?.id, Boolean(position), yawOffset]);

  // ── Another date at the same camera point, turning together. ──
  const [compareId, setCompareId] = useState<string | null>(null);
  const others = captures.filter((c) => c.captureType === 'photo_360' && c.id !== capture?.id && (c.previewUrl ?? c.thumbnailUrl));
  const other = is360 ? others.find((c) => c.id === compareId) : undefined;
  const offset = capture && other ? compareOffset(capture, other).degrees : 0;
  const [otherView, setOtherView] = useState<{ lon: number; lat: number; fov?: number } | undefined>();

  const onPanoChange = (view: { lon: number; lat: number; fov: number }) => {
    pano.current = view;
    if (other) setOtherView({ ...view, lon: view.lon + offset });
    if (linked && aligned && position) bim.current?.lookFrom(position, modelHeading(view.lon, yawOffset!), view.lat, view.fov);
  };
  const onModelLook = (heading: number, pitch: number, fov: number) => {
    if (!linked || !aligned) return;
    const next = { lon: panoLon(heading, yawOffset!), lat: pitch, fov };
    pano.current = next;
    setPanoView(next);
    if (other) setOtherView({ ...next, lon: next.lon + offset });
  };

  const align = useMutation({
    mutationFn: () => {
      const camera = bim.current?.getCameraState();
      if (!camera) throw new Error('The model is not ready yet.');
      const heading = (Math.atan2(camera.target.z - camera.position.z, camera.target.x - camera.position.x) * 180) / Math.PI;
      return savePose(projectId, capture!.id, modelId, ((heading - pano.current.lon) % 360));
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: realityKeys.alignments(projectId) }),
  });

  // ── Model tools ────────────────────────────────────────────────────────
  // Selection, hidden and isolated elements, section, measure and registration points, height range, floors and
  // footprint belong to the open model: useScopedState starts them afresh when the model changes.
  const [guid, setGuid] = useScopedState<string | null>(modelId, null);
  const [hiddenGroups, setHiddenGroups] = useState<Set<DisciplineGroup>>(new Set());
  const [hiddenElements, setHiddenElements] = useScopedState<string[]>(modelId, []);
  const [isolated, setIsolated] = useScopedState<string | null>(modelId, null);
  const [section, setSection] = useScopedState<number | null>(modelId, null);
  const [measuring, setMeasuring] = useState(false);
  const [measure, setMeasure] = useScopedState<Vec3[]>(modelId, []);
  const [draft, setDraft] = useScopedState<DraftPoint[]>(modelId, []);
  const [range, setRange] = useScopedState<{ min: number; max: number } | null>(modelId, null);
  const [floors, setFloors] = useScopedState<FloorLevel[]>(modelId, []);
  const [footprint, setFootprint] = useScopedState<number | null>(modelId, null);
  const [snap, setSnap] = useState(true);
  const [placed, setPlaced] = useScopedState<Vec3 | null>(modelId, null);
  const [surveyRows, setSurveyRows] = useScopedState<SurveyRow[]>(modelId, emptySurveyRows());
  const [surveyRow, setSurveyRow] = useState(0);

  const groupsPresent = useMemo(() => GROUPS.filter((g) => (elements.data ?? []).some((e) => e.ifcType && disciplineOf(e.ifcType) === g)), [elements.data]);
  useEffect(() => {
    if (!modelReady) return;
    const hidden = (elements.data ?? []).filter((e) => (isolated ? e.ifcGuid !== isolated : e.ifcType && hiddenGroups.has(disciplineOf(e.ifcType)))).map((e) => e.ifcGuid);
    void bim.current?.setHiddenGuids([...hidden, ...hiddenElements]);
  }, [modelReady, elements.data, hiddenGroups, hiddenElements, isolated]);
  useEffect(() => { if (modelReady) bim.current?.setSectionHeight(section); }, [modelReady, section]);

  const element = useQuery({ queryKey: ['bim-element', projectId, modelId, guid], queryFn: () => getElementByGuid(projectId, modelId, guid!), enabled: Boolean(guid && modelId), retry: false });
  const [near, setNear] = useState<{ guid: string; id: string; distanceM: number } | 'none' | null>(null);
  useEffect(() => {
    setNear(null);
    if (!guid || !modelReady) return;
    let stale = false;
    void bim.current?.getElementCenter(guid).then((centre) => {
      if (stale || !centre) return;
      const found = nearestStation(centre, stations);
      setNear(found ? { guid, ...found } : 'none');
    });
    return () => { stale = true; };
  }, [guid, modelReady, stations]);

  const onPick = (point: PickedPoint) => {
    if (registering) {
      setDraft((d) => {
        const at = d.findIndex(unresolved);
        return at < 0 ? d : d.map((p, i) => (i === at ? { ...p, model: point } : p));
      });
    } else if (surveying) {
      setSurveyRows((rows) => rows.map((r, i) => (i === surveyRow ? { ...r, model: { x: point.x, y: point.y, z: point.z } } : r)));
    } else if (placing) {
      // The storey floor under the click, so a click on a wall still gives a floor position.
      const floor = [...floors].reverse().find((f) => f.y <= point.y + 0.3);
      setPlaced({ x: point.x, y: floor?.y ?? point.y, z: point.z });
    } else if (measuring) {
      setMeasure((m) => (m.length >= 2 ? [point] : [...m, point]));
    }
  };

  // ── Arriving from "View on site": select that element and go to the camera nearest to it. ──
  const arriving = params.get('element');
  useEffect(() => {
    if (!arriving || !modelReady || !locations.isSuccess || !alignment.isSuccess) return;
    setGuid(arriving);
    void bim.current?.getElementCenter(arriving).then((centre) => {
      const found = centre ? nearestStation(centre, stations) : undefined;
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        next.delete('element');
        if (found) { next.set('location', found.id); next.delete('capture'); }
        return next;
      }, { replace: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arriving, modelReady, locations.isSuccess, alignment.isSuccess]);

  // Turn both panels towards the selected element, when the photo's direction is known.
  useEffect(() => {
    if (!guid || !modelReady || !linked || registering || !aligned || !position) return;
    let stale = false;
    void bim.current?.getElementCenter(guid).then((centre) => {
      if (stale || !centre) return;
      const { heading, pitch } = directionTo(position, centre);
      const next = { lon: panoLon(heading, yawOffset!), lat: pitch };
      pano.current = { ...pano.current, ...next };
      setPanoView(next);
      bim.current?.lookFrom(position, heading, pitch, pano.current.fov);
    });
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guid, modelReady, linked, registering, aligned, stationId, capture?.id, yawOffset]);

  // ── Magnifier and deviation report ─────────────────────────────────────
  const [loupe, setLoupe] = useState(false);
  const snapshot = useRef<(() => string) | null>(null);
  const [report, setReport] = useState<React.ComponentProps<typeof IssueFormModal>['viewState'] | null>(null);
  const members = useQuery({ queryKey: projectKeys.assignableMembers(projectId), queryFn: () => getAssignableMembers(projectId), enabled: report !== null });
  const hierarchy = useQuery({ queryKey: projectKeys.hierarchy(projectId), queryFn: () => getHierarchy(projectId), enabled: report !== null });
  // The issue carries the site photo as the user sees it now, or the model view when there is no 360° photo.
  async function reportDeviation() {
    const camera = bim.current?.getCameraState();
    if (!camera) return;
    const image = snapshot.current?.() ?? bim.current?.getScreenshotDataUrl() ?? null;
    const view = { modelId, cameraPosition: camera.position, cameraTarget: camera.target, screenshotStorageKey: null };
    setReport(view);
    if (image) {
      const screenshotStorageKey = await uploadIssueScreenshot(projectId, image);
      setReport((open) => (open ? { ...open, screenshotStorageKey } : open));
    }
  }

  const issueId = params.get('issue') ?? '';
  const issue = (issues.data ?? []).find((i) => i.id === issueId);
  function chooseIssue(id: string) {
    const next = (issues.data ?? []).find((i) => i.id === id);
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      p.delete('capture');
      if (id) p.set('issue', id); else p.delete('issue');
      if (next?.locationId && (locations.data ?? []).some((l) => l.id === next.locationId)) p.set('location', next.locationId);
      return p;
    }, { replace: true });
    setGuid(next?.elementGuid ?? null);
  }
  useEffect(() => {
    if (modelReady && guid) void bim.current?.selectByGuid(guid);
  }, [modelReady, guid]);

  const markers = useMemo<BimMarker[]>(() => [
    ...stations.filter((s) => !(linked && s.id === stationId)).map((s) => ({ id: s.id, label: s.label, ...s.position, tone: 'station' as const })),
    ...(placing && placed ? [{ id: 'placed', label: 'New camera position', ...placed, tone: 'point' as const }] : []),
    ...measure.map((p, i) => ({ id: `measure-${i}`, label: `Measure point ${i + 1}`, ...p, tone: 'point' as const })),
    ...draft.flatMap((p, i) => (p.model ? [{ id: `draft-${i}`, label: `Registration point ${i + 1}`, ...p.model, tone: 'point' as const, text: String(i + 1) }] : [])),
  ], [stations, measure, draft, linked, stationId, placing, placed]);

  const distance = measure.length === 2 ? Math.hypot(measure[1].x - measure[0].x, measure[1].y - measure[0].y, measure[1].z - measure[0].z) : null;

  const sync = !station ? { tone: 'text-ink-500', text: 'Choose a camera location.' }
    : !position ? { tone: 'text-warn', text: 'Not positioned: register its floor plan, place it in the model, or give it survey coordinates. Until then the two panels move independently.' }
    : !is360 ? { tone: 'text-blueprint', text: 'Position linked. Only 360° photos can also follow the viewing direction.' }
    : !aligned ? { tone: 'text-warn', text: 'Position linked, direction not aligned.' + (canAlign ? ' Turn both panels to face the same feature, then press Align view.' : '') }
    : { tone: 'text-ok', text: linked ? 'Aligned: position and direction move together.' : 'Aligned, linking switched off.' };

  const error = models.error ?? viewerData.error ?? alignment.error ?? locations.error;

  return (
    <div className="flex flex-col">
      <PageHeader
        tabs={<PageTabs label="Reality Capture" tabs={captureTabs(projectId)} />}
        eyebrow={REALITY_EYEBROW}
        title="BIM + Reality"
        subtitle={project.data?.name}
        actions={modelId ? (
          <div className="flex flex-wrap items-center gap-2 md:justify-end">
            <Link to={`/projects/${projectId}/bim/${modelId}`} className="btn-secondary !py-2">Full model viewer</Link>
            {canAlign && (
              <button className="btn-secondary !py-2" onClick={() => { setSurveying((s) => !s); setRegistering(false); setPlacing(false); setMeasuring(false); setLinked(false); bim.current?.fitToModel(); }}>
                {surveying ? 'Close survey control' : 'Survey control'}
              </button>
            )}
            {canAlign && (
              <button className="btn-secondary !py-2" onClick={() => { setRegistering((r) => !r); setDraft([]); setSurveying(false); setPlacing(false); setMeasuring(false); setLinked(true); bim.current?.fitToModel(); }}>
                {registering ? 'Close registration' : 'Register floor plan'}
              </button>
            )}
          </div>
        ) : undefined}
      />

      {error ? (
        <div role="alert" className="m-4 panel p-8 text-center space-y-4">
          <p className="text-sm text-danger">BIM + Reality could not be loaded. {apiErrorMessage(error)}</p>
          <button className="btn-secondary !py-2" onClick={() => queryClient.refetchQueries({ type: 'active' })}>Try again</button>
        </div>
      ) : models.isLoading ? (
        <p className="p-6 text-sm text-ink-500">Loading…</p>
      ) : !modelId ? (
        <div className="m-4 panel p-8 text-center text-sm text-ink-500 space-y-4">
          <p>{(models.data ?? []).length ? 'No model is ready yet. Processing has to finish first.' : 'No BIM model yet. Upload an IFC file to compare the design with the site.'}</p>
          <Link className="btn-primary inline-flex" to={`/projects/${projectId}/bim`}>Go to BIM Models</Link>
        </div>
      ) : (
        <div className="p-2 sm:p-4 space-y-2">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            <SelectField label="Model" value={modelId} onChange={(e) => setParam('model', e.target.value)}>
              {ready.map((m) => <option key={m.id} value={m.id}>{m.name}{(m.version ?? 1) > 1 ? ` (v${m.version})` : ''}</option>)}
            </SelectField>
            <SelectField label="Camera location" value={stationId} onChange={(e) => setParam('location', e.target.value)}>
              {(locations.data ?? []).length === 0 && <option value="">No camera locations yet</option>}
              {(locations.data ?? []).map((l) => <option key={l.id} value={l.id}>{cameraLocationLabel(l)} ({l.captureCount})</option>)}
            </SelectField>
            <SelectField label="Capture date" value={capture?.id ?? ''} disabled={!capture} onChange={(e) => setParam('capture', e.target.value)}>
              {!capture && <option value="">No captures here</option>}
              {capture && !captures.some((c) => c.id === capture.id) && <option value={capture.id}>{capture.title || 'Evidence photo'} (not at this location)</option>}
              {captures.map((c) => <option key={c.id} value={c.id}>{new Date(c.capturedAt).toLocaleString('en-GB', DATE)} · {TYPE[c.captureType]}{c.origin && c.origin !== 'site' ? ' · evidence' : ''}</option>)}
            </SelectField>
            <SelectField label="Issue" value={issueId} onChange={(e) => chooseIssue(e.target.value)}>
              <option value="">{(issues.data ?? []).length ? 'Follow an issue…' : 'No linked issues'}</option>
              {(issues.data ?? []).map((i) => <option key={i.id} value={i.id}>{i.issueNumber ? `${i.issueNumber} · ` : ''}{i.title}</option>)}
            </SelectField>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <p role="status" data-testid="sync-state" className={`${sync.tone} font-medium`}>{sync.text}</p>
            {registration && (
              <span className="text-ink-500">
                {registration.points.length > 2
                  ? `Largest point error ${Math.max(...residuals(registration, registration.points)).toFixed(2)} m (fit only, not checked on site)`
                  : 'Registration unchecked (2 points)'}
              </span>
            )}
            {located && <span className="text-ink-500">Position from {SOURCE_LABEL[located.source]}</span>}
            <span className="ml-auto flex flex-wrap gap-2">
              {visited.length > 1 && (
                <>
                  <button className="btn-ghost !py-2" disabled={at <= 0} onClick={() => setParam('location', visited[at - 1].id)}>Previous point</button>
                  <button className="btn-ghost !py-2" disabled={at >= visited.length - 1} onClick={() => setParam('location', visited[at + 1].id)}>Next point</button>
                </>
              )}
              {station && <button className="btn-ghost !py-2" aria-expanded={details} onClick={() => setDetails(!details)}>Camera details</button>}
              {canAlign && position && is360 && <button className="btn-secondary !py-2" disabled={align.isPending || !modelReady} onClick={() => align.mutate()}>{aligned ? 'Re-align view' : 'Align view'}</button>}
              {position && <button className="btn-ghost !py-2" aria-pressed={linked} onClick={() => { if (linked) bim.current?.fitToModel(); setLinked(!linked); }}>{linked ? 'Unlink panels' : 'Link panels'}</button>}
            </span>
          </div>
          {align.isError && <p className="field-error">{apiErrorMessage(align.error)}</p>}
          {details && station && <div className="panel p-4"><CameraDetails key={station.id} projectId={projectId} locationId={station.id} canEdit={canAlign} /></div>}
          {placing && (
            <PlaceCameraPanel projectId={projectId} modelId={modelId} point={placed} location={station}
              defaultLevelId={ready.find((m) => m.id === modelId)?.levelId}
              onDone={(id) => { setPlacing(false); setPlaced(null); if (id) { setLinked(true); setParam('location', id); } }} />
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
            <section aria-label="BIM model" className="panel overflow-hidden flex flex-col h-[52vh] lg:h-[calc(100dvh-21rem)] lg:min-h-[28rem]">
              <div className="flex flex-wrap items-center gap-2 px-2 py-2 border-b border-base-600 text-xs">
                <button className="btn-ghost !px-2 !py-2" onClick={() => { setLinked(false); bim.current?.fitToModel(); }}>Fit model</button>
                {position && <button className="btn-ghost !px-2 !py-2" onClick={() => { setLinked(true); standAtStation(); }}>Stand at camera</button>}
                <button className={`btn-ghost !px-2 !py-2 ${measuring ? '!text-warn' : ''}`} aria-pressed={measuring} disabled={registering} onClick={() => { setMeasuring(!measuring); setMeasure([]); setPlacing(false); setPlaced(null); }}>Measure</button>
                {canAlign && <button className={`btn-ghost !px-2 !py-2 ${placing ? '!text-warn' : ''}`} aria-pressed={placing} disabled={registering || surveying} onClick={() => { setPlacing(!placing); setPlaced(null); setMeasuring(false); setLinked(false); if (!placing) bim.current?.fitToModel(); }}>Place camera</button>}
                {measuring && <span className="tabular-nums text-warn">{distance === null ? `Click point ${measure.length + 1}` : `${distance.toFixed(2)} m`}</span>}
                {groupsPresent.map((g) => (
                  <label key={g} className="inline-flex items-center gap-2">
                    <input type="checkbox" checked={!hiddenGroups.has(g)} onChange={() => setHiddenGroups((s) => { const n = new Set(s); if (n.has(g)) n.delete(g); else n.add(g); return n; })} />
                    {g}
                  </label>
                ))}
                {(hiddenElements.length > 0 || isolated) && <button className="btn-ghost !px-2 !py-2" onClick={() => { setHiddenElements([]); setIsolated(null); }}>Show all</button>}
                {range && (
                  <label className="inline-flex items-center gap-2 ml-auto">
                    Section
                    <input type="range" aria-label="Section height" min={range.min} max={range.max} step="0.05" value={section ?? range.max}
                      onChange={(e) => setSection(Number(e.target.value) >= range.max - 0.05 ? null : Number(e.target.value))} />
                  </label>
                )}
              </div>
              <div className="flex-1 min-h-0 relative">
                {viewerData.data?.fragmentsUrl ? (
                  <BimViewer key={modelId} ref={bim} fragmentsUrl={viewerData.data.fragmentsUrl}
                    onSelect={(g) => { if (!registering && !measuring && !placing && !surveying) setGuid(g); }}
                    onModelReady={() => {
                      setModelReady(true);
                      setRange(bim.current?.getHeightRange() ?? null);
                      setFootprint(bim.current?.getFootprint?.() ?? null);
                      void bim.current?.getStoreyFloors?.().then(setFloors).catch(() => setFloors([]));
                    }}
                    showEdges
                    snapCorners={registering && snap}
                    onPick={onPick} markers={markers} onLook={onModelLook}
                    onMarkerClick={(id) => { if (stations.some((s) => s.id === id)) { setLinked(true); setParam('location', id); } }} />
                ) : (
                  <p className="p-6 text-sm text-ink-500">{viewerData.isLoading ? 'Loading model…' : viewerData.data?.processingError ?? 'This model has no 3D data.'}</p>
                )}
              </div>
            </section>

            <section aria-label={registering ? 'Floor plan registration' : 'Site reality'} className="panel overflow-hidden flex flex-col h-[52vh] lg:h-[calc(100dvh-21rem)] lg:min-h-[28rem]">
              {surveying ? (
                <SurveyControlPanel projectId={projectId} modelId={modelId} existing={alignment.data?.survey} rows={surveyRows} active={surveyRow}
                  onActive={setSurveyRow} onRows={setSurveyRows} onClose={() => setSurveying(false)} />
              ) : registering ? (
                <RegistrationPanel projectId={projectId} modelId={modelId} registrations={registrations} points={draft} floors={floors} footprintM={footprint} snap={snap} onSnapChange={setSnap} onPointsChange={setDraft} onClose={() => setRegistering(false)} />
              ) : !capture || !captureUrl ? (
                <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6 text-center text-sm text-ink-500">
                  {stationCaptures.isLoading && stationId ? 'Loading captures…' : stationCaptures.isError ? (
                    <><span className="text-danger">{apiErrorMessage(stationCaptures.error)}</span><button className="btn-secondary !py-2" onClick={() => stationCaptures.refetch()}>Try again</button></>
                  ) : (
                    <>
                      <span>{station ? 'No captures at this camera location yet.' : 'Place camera locations on a floor plan, then add captures to them.'}</span>
                      <Link className="btn-secondary !py-2" to={`/projects/${projectId}/captures?view=map`}>Open camera map</Link>
                    </>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b border-base-600 text-xs">
                    <span className="font-semibold truncate">{capture.title || 'Untitled capture'}</span>
                    <span className="text-ink-500">{TYPE[capture.captureType]} · {new Date(capture.capturedAt).toLocaleString('en-GB', DATE)}{capture.capturedByName ? ` · ${capture.capturedByName}` : ''}{capture.phase ? ` · ${capture.phase.replace(/_/g, ' ')}` : ''}</span>
                    {is360 && others.length > 0 && (
                      <Listbox aria-label="Compare with another date" className="field-input !py-2 !text-xs w-auto" value={other?.id ?? ''}
                        onChange={(e) => { setCompareId(e.target.value || null); setOtherView({ lon: pano.current.lon + (compareOffset(capture, others.find((c) => c.id === e.target.value) ?? capture).degrees), lat: pano.current.lat, fov: pano.current.fov }); }}>
                        <option value="">Compare with…</option>
                        {others.map((c) => <option key={c.id} value={c.id}>{new Date(c.capturedAt).toLocaleString('en-GB', DATE)}</option>)}
                      </Listbox>
                    )}
                    {capture.captureType !== 'video' && <button className={`btn-ghost !px-2 !py-2 ml-auto ${loupe ? '!text-warn' : ''}`} aria-pressed={loupe} onClick={() => setLoupe(!loupe)}>Loupe</button>}
                  </div>
                  <div className="flex-1 min-h-0 bg-base-950 flex items-center justify-center">
                    {is360 ? (
                      <ThreeJsViewer key={capture.id} imageUrl={captureUrl} hotspots={[]} view={panoView} onViewChange={onPanoChange} onRetry={() => void stationCaptures.refetch()} loupe={loupe} snapshotRef={snapshot} />
                    ) : capture.captureType === 'video' ? (
                      <SiteVideo key={capture.id} src={captureUrl} />
                    ) : (
                      <ImageLoupe key={capture.id} src={captureUrl} alt={capture.title ?? 'Capture'} on={loupe} />
                    )}
                  </div>
                  {other && (
                    <div className="flex-1 min-h-0 bg-base-950 border-t border-base-600 relative">
                      <span className="absolute top-2 left-2 z-10 rounded bg-base-950/90 px-2 text-xs">{new Date(other.capturedAt).toLocaleString('en-GB', DATE)}</span>
                      <ThreeJsViewer key={other.id} imageUrl={(other.previewUrl ?? other.thumbnailUrl)!} hotspots={[]} view={otherView}
                        onViewChange={(v) => { const next = { ...v, lon: v.lon - offset }; setPanoView(next); onPanoChange(next); setOtherView(v); }} />
                    </div>
                  )}
                </>
              )}
            </section>
          </div>

          {(guid || issue) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-2 text-xs">
              {guid && (
                <div className="panel p-4 space-y-2" data-testid="element-panel">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold break-words">{element.data?.ifcName || element.data?.ifcType || (element.isError ? 'Element not in this model' : 'Element')}</div>
                      <div className="text-ink-500">{element.data ? [element.data.ifcType, element.data.spatialNodeName].filter(Boolean).join(' · ') : element.isError ? '' : 'Loading…'}</div>
                    </div>
                    <button className="btn-ghost !px-2 !py-2" onClick={() => { setGuid(null); setIsolated(null); }}>Close</button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {element.data && <button className="btn-primary !py-2" disabled={!modelReady} onClick={() => void reportDeviation()}>Report deviation</button>}
                    <button className="btn-secondary !py-2" onClick={() => setIsolated(isolated === guid ? null : guid)}>{isolated === guid ? 'End isolation' : 'Isolate'}</button>
                    <button className="btn-secondary !py-2" onClick={() => { setHiddenElements((h) => [...h, guid]); setGuid(null); }}>Hide</button>
                  </div>
                  {near === 'none' && <p className="text-ink-500">No registered camera near this element, so there is no site view for it.</p>}
                  {near && near !== 'none' && (
                    <p>
                      <button className="text-blueprint underline" onClick={() => { setLinked(true); setParam('location', near.id); }}>
                        Nearest camera: {stations.find((s) => s.id === near.id)?.label}
                      </button>
                      <span className="text-ink-500"> · {near.distanceM.toFixed(1)} m away. Walls are not considered, so check it really shows the element.</span>
                    </p>
                  )}
                  {(issues.data ?? []).filter((i) => i.elementGuid === guid).map((i) => (
                    <button key={i.id} className="block text-blueprint underline text-left" onClick={() => chooseIssue(i.id)}>Issue: {i.title}</button>
                  ))}
                </div>
              )}
              {issue && (
                <div className="panel p-4 space-y-2" data-testid="issue-panel">
                  <div className="text-sm font-semibold break-words">{issue.title}</div>
                  <div className="text-ink-500">{[issue.issueNumber, issue.status.replace(/_/g, ' '), issue.priority].filter(Boolean).join(' · ')}</div>
                  <p className="text-ink-500">{issue.elementGuid ? 'Linked to a model element.' : 'No model element linked.'} {issue.locationId ? 'Linked to a location.' : 'No location linked.'}</p>
                  <div className="flex flex-wrap gap-2">
                    {issue.captureIds.map((id, i) => <button key={id} className="btn-secondary !py-2" onClick={() => setParam('capture', id)}>Evidence {i + 1}</button>)}
                    <Link className="btn-ghost !py-2" to={`/projects/${projectId}/issues?issueId=${issue.id}`}>Open issue</Link>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {report !== null && element.data && (
        <IssueFormModal
          open onClose={() => setReport(null)} projectId={projectId} members={members.data ?? []} hierarchy={hierarchy.data ?? []}
          defaultElementId={element.data.id} defaultElementName={element.data.ifcName ?? element.data.ifcType.replace('IFC', '')} viewState={report}
        />
      )}
    </div>
  );
}
