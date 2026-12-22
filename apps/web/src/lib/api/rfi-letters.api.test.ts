import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiPut: vi.fn() }));

import type { Project } from '@engineeringos/types';
import { apiGet, apiPost, apiPut } from './client';
import {
  buildDefaultLetterBody, formatMemberRole, getRfiLetter, saveRfiLetter, shareRfiLetter, type DefaultLetterBodyRfi,
} from './rfi-letters.api';

const rfi = (over: Partial<DefaultLetterBodyRfi> = {}): DefaultLetterBodyRfi => ({
  rfiNumber: 'RFI-012', subject: 'Slab level clash',
  costImpactLevel: 'no', costImpactAmount: null, costImpactCurrency: null, costImpactDescription: null,
  timeImpactLevel: 'no', timeImpactDays: null, timeImpactDescription: null,
  ...over,
}) as DefaultLetterBodyRfi;

const project = { name: 'Yamm Beach Villas', code: 'YBV' } as Project;
const base = { project, recipientName: 'Jane Doe', recipientTitle: 'Project Manager', senderName: 'Sam Lee', senderTitle: 'Engineering Manager' };

describe('rfi-letters.api endpoints', () => {
  beforeEach(() => vi.clearAllMocks());

  it('gets, saves (PUT) and shares a letter', async () => {
    vi.mocked(apiGet).mockResolvedValueOnce(null);
    await expect(getRfiLetter('p1', 'r1')).resolves.toBeNull();
    expect(apiGet).toHaveBeenCalledWith('/projects/p1/rfis/r1/letter');

    const payload = { recipientUserId: 'u1', recipientTitle: 'PM', body: 'Hello' };
    await saveRfiLetter('p1', 'r1', payload);
    expect(apiPut).toHaveBeenCalledWith('/projects/p1/rfis/r1/letter', payload);

    await shareRfiLetter('p1', 'r1');
    expect(apiPost).toHaveBeenCalledWith('/projects/p1/rfis/r1/letter/share');
  });
});

describe('formatMemberRole', () => {
  it('turns a snake_case role into a title', () => {
    expect(formatMemberRole('project_lead')).toBe('Project Lead');
    expect(formatMemberRole('qa__qc_manager')).toBe('Qa Qc Manager');
    expect(formatMemberRole('viewer')).toBe('Viewer');
  });

  it('returns an empty string when there is no role', () => {
    expect(formatMemberRole()).toBe('');
    expect(formatMemberRole('')).toBe('');
  });
});

describe('buildDefaultLetterBody', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-22T10:00:00Z')); });
  afterEach(() => vi.useRealTimers());

  it('writes a cost-and-time notice with amounts, days and descriptions', () => {
    const body = buildDefaultLetterBody({
      ...base,
      rfi: rfi({
        costImpactLevel: 'yes', costImpactAmount: 12500, costImpactCurrency: 'AED', costImpactDescription: 'Extra rebar',
        timeImpactLevel: 'potential', timeImpactDays: 14, timeImpactDescription: 'Pour delayed',
      } as never),
    });
    const lines = body.split('\n');
    expect(lines[0]).toBe('NOTICE OF COST AND TIME IMPACT');
    expect(lines).toContain('To: Jane Doe, Project Manager');
    expect(lines).toContain('From: Sam Lee');
    expect(lines).toContain('Date: 22 Dec 2026');
    expect(lines).toContain('Project: Yamm Beach Villas (YBV)');
    expect(lines).toContain('Reference: RFI RFI-012 — Slab level clash');
    expect(lines).toContain('assessed as carrying a cost and time impact to the Works.');
    expect(lines).toContain('Cost impact: AED 12500 — Extra rebar');
    expect(lines).toContain('Time impact: 14 calendar days — Pour delayed');
    expect(lines.slice(-3)).toEqual(['Regards,', 'Sam Lee', 'Engineering Manager']);
  });

  it('writes a cost-only notice with TBD when no amount is known', () => {
    const body = buildDefaultLetterBody({ ...base, rfi: rfi({ costImpactLevel: 'tbd' } as never) });
    expect(body.startsWith('NOTICE OF COST IMPACT\n')).toBe(true);
    expect(body).toContain('Cost impact: TBD');
    expect(body).not.toContain('Time impact:');
    expect(body).toContain('carrying a cost impact');
  });

  it('writes a time-only notice and omits the currency when none is set', () => {
    const body = buildDefaultLetterBody({ ...base, rfi: rfi({ timeImpactLevel: 'yes' } as never) });
    expect(body.split('\n')[0]).toBe('NOTICE OF TIME IMPACT');
    expect(body).toContain('Time impact: TBD');
    expect(body).not.toContain('Cost impact:');

    const amountOnly = buildDefaultLetterBody({ ...base, rfi: rfi({ costImpactLevel: 'yes', costImpactAmount: 500 } as never) });
    expect(amountOnly).toContain('Cost impact: 500');
  });

  it('uses placeholders for a missing recipient, project, RFI number and sender title', () => {
    const body = buildDefaultLetterBody({
      rfi: rfi({ rfiNumber: null, costImpactLevel: 'yes' } as never),
      project: undefined, recipientName: '   ', recipientTitle: 'Client', senderName: 'Sam Lee', senderTitle: undefined,
    } as never);
    const lines = body.split('\n');
    expect(lines).toContain('To: [Recipient Name], Client');
    expect(lines).toContain('Project: —');
    expect(lines).toContain('Reference: RFI — — Slab level clash');
    expect(lines[lines.length - 1]).toBe('');
  });

  it('shows the project name alone when it has no code', () => {
    const body = buildDefaultLetterBody({ ...base, project: { name: 'Tower A' } as Project, rfi: rfi({ costImpactLevel: 'yes' } as never) });
    expect(body).toContain('Project: Tower A\n');
  });
});
