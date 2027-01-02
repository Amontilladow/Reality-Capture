import { amnexAccess, inspectionProblems, riskBand, DEFAULT_RISK_MATRIX, type ChecklistItem } from '@engineeringos/types';
import { addMonths, buildDashboard, currentBand, monthsBetween, rate, type DashAction, type DashIncident } from './dashboard-maths';
import { cleanAnswers } from './amnex-inspections.service';
import { isSerious } from './amnex-incidents.service';
import { assertSecondPerson, reference, type Ctx } from './amnex-common.service';
import { STANDARD_CHECKLISTS } from './standard-checklists';
import { restrictedRoleMayWrite } from '../../common/guards/site-role-restriction.guard';

const access = (companyRole: Parameters<typeof amnexAccess>[0]['companyRole'], projectRole?: string, managesRecords?: boolean) =>
  amnexAccess({ companyRole, projectRole, managesRecords });

describe('who may do what in AMNEX', () => {
  it('gives the HSE team investigation and the confidential records', () => {
    for (const role of ['hse_manager', 'senior_hse_engineer'] as const) {
      expect(access(role, 'viewer')).toMatchObject({ manage: true, investigate: true, confidential: true });
    }
    expect(access('hse_officer', 'viewer')).toMatchObject({ record: true, investigate: true, manage: false, confidential: true });
  });

  it('lets a project lead manage without opening personal details', () => {
    expect(access('project_manager', 'project_lead')).toMatchObject({ manage: true, confidential: false });
    expect(access('civil_engineer', 'viewer', true)).toMatchObject({ manage: true, confidential: false });
  });

  it('gives outside parties and the subcontractor project role nothing', () => {
    expect(Object.values(access('client_representative', 'viewer'))).not.toContain(true);
    expect(Object.values(access('sub_project_manager', 'viewer'))).not.toContain(true);
    expect(Object.values(access('civil_engineer', 'subcontractor'))).not.toContain(true);
  });

  it('lets site staff write in AMNEX despite their read-only rule elsewhere', () => {
    for (const path of ['/api/v1/projects/p/amnex/hazards', '/api/v1/projects/p/amnex/incidents']) {
      expect(restrictedRoleMayWrite('civil_engineer', 'POST', path)).toBe(true);
      expect(restrictedRoleMayWrite('construction_manager', 'POST', path)).toBe(true);
    }
    expect(restrictedRoleMayWrite('construction_manager', 'POST', '/api/v1/projects/p/amnex-other')).toBe(false);
  });

  it('asks for a second person, except from a super admin', () => {
    const ctx = (companyRole: string) => ({ userId: 'u', companyRole }) as Ctx;
    expect(() => assertSecondPerson('u', ctx('hse_manager'))).toThrow('Someone else');
    expect(() => assertSecondPerson('u', ctx('super_admin'))).not.toThrow();
  });
});

describe('risk and records', () => {
  it('bands a score by the matrix thresholds', () => {
    expect([1, 5, 10, 16, 25].map((s) => riskBand(s, DEFAULT_RISK_MATRIX))).toEqual(['low', 'medium', 'high', 'critical', 'critical']);
  });

  it('counts a hazard at its residual rating only once approved', () => {
    const h = { likelihood: 5, severity: 5, residualLikelihood: 1, residualSeverity: 1 };
    expect(currentBand({ ...h, status: 'submitted' }, DEFAULT_RISK_MATRIX)).toBe('critical');
    expect(currentBand({ ...h, status: 'approved' }, DEFAULT_RISK_MATRIX)).toBe('low');
  });

  it('numbers records and marks the serious incidents', () => {
    expect([reference('hazard', 7), reference('jsa', 12), reference('action', 12345)]).toEqual(['HAZ-0007', 'JSA-0012', 'CA-12345']);
    expect(isSerious('near_miss', 4)).toBe(true);
    expect(isSerious('lti', 1)).toBe(true);
    expect(isSerious('first_aid', 2)).toBe(false);
  });
});

describe('checklists', () => {
  const items: ChecklistItem[] = [
    { id: 'i1', label: 'Guard fitted', type: 'pass_fail' },
    { id: 'i2', label: 'Why not', type: 'text', required: true, showIf: { item: 'i1', equals: 'fail' } },
    { id: 'i3', label: 'Reading', type: 'number', required: false },
  ];

  it('asks for an answer only where the item is shown', () => {
    expect(inspectionProblems(items, { i1: { value: 'pass' }, i3: { value: '' } })).toEqual([]);
    expect(inspectionProblems(items, { i1: { value: 'fail', note: 'Missing', severity: 'low' } }).join(' ')).toContain('Why not');
  });

  it('drops answers to items that are not on the checklist, and fields it does not know', () => {
    const cleaned = cleanAnswers(items, { i1: { value: 'fail', severity: 'huge', assigneeId: 'nobody', extra: 1 }, other: { value: 'x' } });
    expect(Object.keys(cleaned)).toEqual(['i1']);
    expect(cleaned.i1).toEqual({ value: 'fail', note: '', assigneeId: null, contractorId: null, dueDate: null });
  });

  it('ships fourteen standard checklists with safe item ids', () => {
    expect(STANDARD_CHECKLISTS).toHaveLength(14);
    for (const list of STANDARD_CHECKLISTS) {
      for (const item of list.items) expect(item.id).toMatch(/^[a-z0-9]+$/);
    }
  });
});

describe('command centre arithmetic', () => {
  it('steps through months across a year end', () => {
    expect(monthsBetween('2025-11', '2026-02')).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2025-12', 1)).toBe('2026-01');
  });

  it('gives a rate only when every month has hours', () => {
    const hours = new Map([['2026-01', 50_000]]);
    expect(rate(1, 200_000, ['2026-01'], hours, null)).toEqual({ value: 4, unavailable: null });
    expect(rate(1, 200_000, ['2026-01', '2026-02'], hours, null).value).toBeNull();
    expect(rate(0, 200_000, ['2026-01'], hours, null)).toEqual({ value: 0, unavailable: null });
    expect(rate(1, 200_000, ['2026-01'], hours, 'no').unavailable).toBe('no');
  });

  const incident = (over: Partial<DashIncident>): DashIncident => ({ type: 'near_miss', severity: 1, lostDays: 0, month: '2026-01', contractorId: null, ...over });
  const action = (over: Partial<DashAction>): DashAction => ({ status: 'open', priority: 'low', contractorId: null, ageDays: 0, overdue: false, closedMonth: null, closedOnTime: null, ...over });
  const base = { from: '2026-01', to: '2026-01', matrix: DEFAULT_RISK_MATRIX, placeFiltered: false, contractors: [{ id: 'c1', name: 'Steel Co' }, { id: 'c2', name: 'Idle Co' }], incidents: [], hazards: [], actions: [], inspections: [], hours: [] };

  it('leaves out incidents outside the period and uses the contractor’s own hours', () => {
    const d = buildDashboard({
      ...base, contractorId: 'c1',
      incidents: [incident({ type: 'lti', contractorId: 'c1', lostDays: 3 }), incident({ month: '2025-12' })],
      hours: [{ month: '2026-01', contractorId: null, hours: 1_000_000 }, { month: '2026-01', contractorId: 'c1', hours: 10_000 }],
    });
    expect(d.incidents).toMatchObject({ total: 1, lostTime: 1, lostDays: 3 });
    expect(d).toMatchObject({ manHours: 10_000, ltifr: { value: 100 } });
    expect(d.contractors.map((c) => c.name)).toEqual(['Steel Co']);
  });

  it('ages open actions and reports no pass rate when nothing was checked', () => {
    const d = buildDashboard({
      ...base,
      actions: [action({ ageDays: 3 }), action({ ageDays: 120, overdue: true }), action({ status: 'closed', closedMonth: '2026-01', closedOnTime: true })],
    });
    expect(d.actions).toMatchObject({ open: 2, overdue: 1, closedInPeriod: 1, closedOnTime: 1 });
    expect(d.actions.ageing.map((a) => a.count)).toEqual([1, 0, 0, 1]);
    expect(d.inspections.passRate).toBeNull();
    expect(d.trir.value).toBeNull();
  });
});

describe('AMNEX study gaps', () => {
  const base = { from: '2026-03', to: '2026-03', matrix: DEFAULT_RISK_MATRIX, placeFiltered: false, contractors: [], hazards: [], actions: [], inspections: [], hours: [], today: '2026-03-31' };
  const lti = { type: 'lti' as const, severity: 4, lostDays: 2, month: '2026-01', date: '2026-01-31', contractorId: null };

  it('counts days from the latest lost-time injury even outside the period, and claims nothing when none is recorded', () => {
    expect(buildDashboard({ ...base, incidents: [lti] }).daysSinceLostTime).toBe(59);
    expect(buildDashboard({ ...base, incidents: [] }).daysSinceLostTime).toBeNull();
  });

  it('treats a near miss that could have killed as serious', () => {
    expect(isSerious('near_miss', 1)).toBe(false);
    expect(isSerious('near_miss', 1, 5)).toBe(true);
  });
});
