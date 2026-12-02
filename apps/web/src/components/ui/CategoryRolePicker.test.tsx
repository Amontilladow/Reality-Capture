import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SELF_REQUESTABLE_COMPANY_ROLES, ASSIGNABLE_COMPANY_ROLES, COMPANY_ROLE_PICKER_GROUPS, PARTY_PICKER_GROUP_IDS, DORMANT_COMPANY_ROLES, type CompanyRole } from '@engineeringos/types';
import { CategoryRolePicker } from './CategoryRolePicker';
import { COMPANY_ROLE_LABELS } from '../../lib/issue-constants';

function Harness({ initial }: { initial: CompanyRole }) {
  const [role, setRole] = useState<CompanyRole>(initial);
  return (
    <>
      <CategoryRolePicker roles={SELF_REQUESTABLE_COMPANY_ROLES} value={role} onChange={setRole} />
      <output data-testid="role">{role}</output>
    </>
  );
}

describe('CategoryRolePicker', () => {
  it('shows the role under its main category and offers only that category\'s roles', async () => {
    const user = userEvent.setup();
    render(<Harness initial="construction_manager" />);
    expect(screen.getByRole('combobox', { name: 'Team' })).toHaveTextContent('Construction Team');
    await user.click(screen.getByRole('combobox', { name: 'Role' }));
    const names = screen.getAllByRole('option').map((o) => o.textContent);
    expect(names).toEqual(['Project Director', 'Project Manager', 'Construction Manager', 'Planning Manager', 'Sr. Planning Engineer', 'Planning Engineer', 'Sr. Project Engineer', 'Project Engineer', 'Sr. NOC / Stakeholder Engineer', 'NOC / Stakeholder Engineer']);
  });

  it('picks the first role of a newly chosen category', async () => {
    const user = userEvent.setup();
    render(<Harness initial="construction_manager" />);
    await user.click(screen.getByRole('combobox', { name: 'Team' }));
    await user.click(screen.getByRole('option', { name: 'Document Control' }));
    expect(screen.getByTestId('role')).toHaveTextContent('project_document_controller');
  });

  it('lists real job titles by discipline, with no generic or retired roles', async () => {
    const user = userEvent.setup();
    render(<Harness initial="mechanical_engineer" />);
    expect(screen.getByRole('combobox', { name: 'Team' })).toHaveTextContent('Engineering – MEP');
    await user.click(screen.getByRole('combobox', { name: 'Role' }));
    const names = screen.getAllByRole('option').map((o) => o.textContent);
    expect(names).toEqual([
      'Sr. Mechanical (HVAC) Engineer', 'Mechanical (HVAC) Engineer', 'Sr. Electrical Engineer', 'Electrical Engineer',
      'Sr. Plumbing & Drainage Engineer', 'Plumbing & Drainage Engineer', 'Sr. Fire Fighting Engineer', 'Fire Fighting Engineer',
      'MEP Coordinator', 'MEP Draftsman', 'MEP BIM Modeler',
    ]);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('combobox', { name: 'Team' }));
    const teams = screen.getAllByRole('option').map((o) => o.textContent);
    expect(teams).toEqual(expect.arrayContaining(['Engineering – Architecture', 'Engineering – Civil & Structural', 'Engineering – MEP', 'Engineering – BIM & Technical']));
    expect(teams).not.toContain('Engineering Team');
  });

  it('still shows an old generic title someone holds, marked as old, instead of silently switching it', () => {
    render(<Harness initial="engineering_team_member" />);
    expect(screen.getByRole('combobox', { name: 'Team' })).toHaveTextContent('Engineering Team (old title)');
    expect(screen.getByRole('combobox', { name: 'Role' })).toHaveTextContent('Engineering Team Member (old title)');
  });
});

describe('COMPANY_ROLE_PICKER_GROUPS', () => {
  it('lists every assignable role in exactly one group, so no title is missing from sign-up', () => {
    const listed = COMPANY_ROLE_PICKER_GROUPS.flatMap((g) => g.roles);
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual([...ASSIGNABLE_COMPANY_ROLES].sort());
  });
});

describe('engineering titles come in pairs', () => {
  it('every engineer (and architect) title has a Sr. grade in the same team, listed just before it', () => {
    for (const g of COMPANY_ROLE_PICKER_GROUPS) {
      const labels = g.roles.map((r) => COMPANY_ROLE_LABELS[r]);
      labels.forEach((label, i) => {
        if (label.startsWith('Sr. ')) return;
        if (/Engineer\b|^Architect$/.test(label)) {
          expect(labels[i - 1], `${label} needs "Sr. ${label}" before it in ${g.label}`).toBe(`Sr. ${label}`);
        }
      });
    }
  });
});

describe('planning in every company', () => {
  it('every party offers a Planning Manager, a Sr. Planning Engineer and a Planning Engineer', () => {
    for (const id of PARTY_PICKER_GROUP_IDS) {
      const group = COMPANY_ROLE_PICKER_GROUPS.find((g) => g.id === id);
      expect(group, `party group ${id}`).toBeDefined();
      const labels = group!.roles.map((r) => COMPANY_ROLE_LABELS[r]);
      expect(labels.some((l) => /Planning Manager$/.test(l)), `${group!.label}: Planning Manager`).toBe(true);
      expect(labels.some((l) => /^Sr\. .*Planning Engineer$/.test(l)), `${group!.label}: Sr. Planning Engineer`).toBe(true);
      expect(labels.some((l) => !l.startsWith('Sr. ') && /Planning Engineer$/.test(l)), `${group!.label}: Planning Engineer`).toBe(true);
    }
  });
});

describe('dormant parties stay hidden until switched on', () => {
  it('offers no dormant title in any picker, and none can be assigned', () => {
    const listed = new Set(COMPANY_ROLE_PICKER_GROUPS.flatMap((g) => g.roles as readonly string[]));
    for (const r of DORMANT_COMPANY_ROLES) {
      expect(listed.has(r), r).toBe(false);
      expect((ASSIGNABLE_COMPANY_ROLES as readonly string[]).includes(r), r).toBe(false);
    }
  });
});
