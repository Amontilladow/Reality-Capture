import { buildSteps, canActOnStep, countLeaveDays, IT_BUNDLES, IT_CHAIN, IT_ITEMS, LEAVE_CHAIN, RequestValidationError, validateGenericData, validateItData, validateLeaveData } from './request-rules';

describe('countLeaveDays', () => {
  it('counts both end days, matching the paper form (28 Dec to 10 Jan = 14)', () => {
    expect(countLeaveDays('2026-12-28', '2027-01-10')).toBe(14);
    expect(countLeaveDays('2026-12-12', '2026-12-12')).toBe(1);
  });
});

describe('validateLeaveData', () => {
  const ok = { leaveType: 'annual', from: '2026-12-28', to: '2027-01-10', replacementRequired: false };
  it('computes total days itself and ignores a client-supplied value', () => {
    expect(validateLeaveData({ ...ok, totalDays: 99 }).totalDays).toBe(14);
  });
  it('rejects bad types, bad or reversed dates and over-long leave', () => {
    expect(() => validateLeaveData({ ...ok, leaveType: 'holiday' })).toThrow(RequestValidationError);
    expect(() => validateLeaveData({ ...ok, from: '2026-02-30' })).toThrow(RequestValidationError);
    expect(() => validateLeaveData({ ...ok, to: '2026-12-01' })).toThrow(RequestValidationError);
    expect(() => validateLeaveData({ ...ok, from: '2026-01-01', to: '2027-12-31' })).toThrow(RequestValidationError);
  });
  it('keeps the replacement name only when a replacement is required', () => {
    expect(validateLeaveData({ ...ok, replacementName: 'A' }).replacementName).toBeNull();
    expect(validateLeaveData({ ...ok, replacementRequired: true, replacementName: 'A' }).replacementName).toBe('A');
  });
});

const who = { employeeNo: 'M4-1', email: 'a@m4.test' };

describe('validateItData', () => {
  it('needs the employee number and a valid email from the requester', () => {
    expect(() => validateItData({ items: ['email_id'], team: 'mep', email: 'a@m4.test' })).toThrow(/employee number/i);
    expect(() => validateItData({ items: ['email_id'], team: 'mep', employeeNo: '1', email: 'nope' })).toThrow(/email/i);
  });
  it('accepts the new joiner bundle and de-duplicates', () => {
    const r = validateItData({ ...who, items: [...IT_BUNDLES.new_joiner.items, 'email_id'], reason: 'New Joiner', team: 'civil' });
    expect(r.items).toEqual(IT_BUNDLES.new_joiner.items);
  });
  it('rejects empty, unknown and unexplained "other" items', () => {
    expect(() => validateItData({ ...who, items: [], team: 'mep' })).toThrow(RequestValidationError);
    expect(() => validateItData({ ...who, items: ['nuclear_reactor'], team: 'mep' })).toThrow(RequestValidationError);
    expect(() => validateItData({ ...who, items: ['other_hardware'], team: 'mep' })).toThrow(RequestValidationError);
    expect(() => validateItData({ ...who, items: ['other_hardware'], otherHardware: 'Dock', team: 'mep' })).not.toThrow();
  });
  it('keeps Desktop PC and Laptop as two separate, independently selectable items', () => {
    expect(IT_ITEMS.desktop_pc.label).toMatch(/Desktop PC/);
    expect(IT_ITEMS.laptop.label).toMatch(/Laptop/);
    expect(validateItData({ ...who, items: ['desktop_pc'], team: 'civil' }).items).toEqual(['desktop_pc']);
    expect(validateItData({ ...who, items: ['laptop'], team: 'civil' }).items).toEqual(['laptop']);
    expect(validateItData({ ...who, items: ['desktop_pc', 'laptop'], team: 'civil' }).items).toEqual(['desktop_pc', 'laptop']);
  });
  it('still accepts the old combined option on existing requests, but not alongside the new ones', () => {
    expect(validateItData({ ...who, items: ['desktop_laptop'], team: 'mep' }).items).toEqual(['desktop_laptop']);
    expect(() => validateItData({ ...who, items: ['desktop_laptop', 'laptop'], team: 'mep' })).toThrow(RequestValidationError);
  });
  it('requires the responsible team, Civil or MEP, and saves it', () => {
    expect(() => validateItData({ ...who, items: ['email_id'] })).toThrow(/responsible team/i);
    expect(() => validateItData({ ...who, items: ['email_id'], team: 'hvac' })).toThrow(/responsible team/i);
    expect(validateItData({ ...who, items: ['email_id'], team: 'civil' }).team).toBe('civil');
    expect(validateItData({ ...who, items: ['email_id'], team: 'mep' }).team).toBe('mep');
  });
  it('the bundle only names real items', () => {
    for (const i of IT_BUNDLES.new_joiner.items) expect(IT_ITEMS[i]).toBeDefined();
  });
});

describe('validateGenericData', () => {
  const fields = [
    { key: 'what', label: 'What', type: 'text' as const, required: true },
    { key: 'when', label: 'When', type: 'date' as const },
    { key: 'kind', label: 'Kind', type: 'select' as const, options: ['a', 'b'] },
  ];
  it('enforces required fields, types and options, and drops unknown keys', () => {
    expect(() => validateGenericData({}, fields)).toThrow(RequestValidationError);
    expect(() => validateGenericData({ what: 'x', kind: 'z' }, fields)).toThrow(RequestValidationError);
    expect(() => validateGenericData({ what: 'x', when: 'tomorrow' }, fields)).toThrow(RequestValidationError);
    expect(validateGenericData({ what: 'x', kind: 'a', hack: 1 }, fields)).toEqual({ what: 'x', kind: 'a' });
  });
});

describe('buildSteps', () => {
  it('leave: skips the optional Projects Director unless the project has one', () => {
    expect(buildSteps(LEAVE_CHAIN, { direct: 'm', projectDirectors: [] }).map((s) => s.role)).toEqual(['direct_manager', 'operations_manager', 'hr_admin_manager', 'general_manager']);
    expect(buildSteps(LEAVE_CHAIN, { direct: 'm', projectDirectors: ['d1'] }).map((s) => s.role)).toEqual(['direct_manager', 'projects_director', 'operations_manager', 'hr_admin_manager', 'general_manager']);
  });
  it('numbers steps 1..n without gaps', () => {
    expect(buildSteps(LEAVE_CHAIN, { direct: null, projectDirectors: [] }).map((s) => s.seq)).toEqual([1, 2, 3, 4]);
  });
  it('leave: the direct manager is the named line manager, or the Engineering Manager when there is none', () => {
    expect(buildSteps(LEAVE_CHAIN, { direct: 'm1', projectDirectors: [] })[0]).toMatchObject({ role: 'direct_manager', userId: 'm1' });
    expect(buildSteps(LEAVE_CHAIN, { direct: null, projectDirectors: [] })[0]).toMatchObject({ role: 'engineering_manager', userId: null });
  });
  it('IT: Engineering Manager then Operations Manager, nothing else', () => {
    expect(buildSteps(IT_CHAIN, { direct: 'm1', projectDirectors: [] }).map((s) => [s.role, s.userId])).toEqual([['engineering_manager', null], ['operations_manager', null]]);
  });
});

describe('canActOnStep', () => {
  const actor = { id: 'u1', email: 'a@x.com' };
  it('a named step belongs only to that person', () => {
    expect(canActOnStep({ role: 'direct_manager', userId: 'u1' }, actor, new Set(), [])).toBe(true);
    expect(canActOnStep({ role: 'direct_manager', userId: 'u2' }, actor, new Set(['direct_manager']), [])).toBe(false);
  });
  it('a company role belongs to its holders only', () => {
    expect(canActOnStep({ role: 'general_manager', userId: null }, actor, new Set(['general_manager']), [])).toBe(true);
    expect(canActOnStep({ role: 'general_manager', userId: null }, actor, new Set(['hr_manager']), [])).toBe(false);
  });
  it('the Projects Director step belongs to that project\'s directors only', () => {
    expect(canActOnStep({ role: 'projects_director', userId: null }, actor, new Set(), ['u1'])).toBe(true);
    expect(canActOnStep({ role: 'projects_director', userId: null }, actor, new Set(['projects_director']), ['u2'])).toBe(false);
  });
});

describe('IT items added for engineering teams', () => {
  const wanted = ['monitor', 'screen_extender', 'portable_hdd', 'headphones', 'ups', 'keyboard_mouse', 'docking_station', 'webcam', 'autodesk_software', 'bluebeam', 'acc_access', 'vpn_access'];
  it('exist and can be requested', () => {
    for (const k of wanted) expect(IT_ITEMS[k]).toBeDefined();
    expect(validateItData({ ...who, items: wanted, team: 'mep' }).items).toEqual(wanted);
  });
  it('the screen, portable hard disk, laptop screen extender, headphones and UPS are hardware', () => {
    for (const k of ['monitor', 'portable_hdd', 'screen_extender', 'headphones', 'ups']) expect(IT_ITEMS[k].group).toBe('hardware');
  });
});
