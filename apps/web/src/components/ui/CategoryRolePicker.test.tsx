import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SELF_REQUESTABLE_COMPANY_ROLES, ASSIGNABLE_COMPANY_ROLES, COMPANY_ROLE_PICKER_GROUPS, PARTY_PICKER_GROUP_IDS, DORMANT_COMPANY_ROLES, COMPANY_ROLE_WEIGHT, getOrgCategory, type CompanyRole } from '@engineeringos/types';
import { CategoryRolePicker } from './CategoryRolePicker';
import { COMPANY_ROLE_LABELS } from '../../lib/constants/issue-constants';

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
    expect(names).toEqual(['Project Director', 'Project Manager', 'Construction Manager', 'Planning Manager', 'Sr. Planning Engineer', 'Planning Engineer', 'Sr. Project Engineer', 'Project Engineer', 'Sr. NOC / Stakeholder Engineer', 'NOC / Stakeholder Engineer', 'Sr. Project Quantity Surveyor', 'Project Quantity Surveyor', 'HSE Manager', 'Sr. HSE Engineer', 'HSE Engineer', 'HSE Officer']);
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
      'Sr. Mechanical (HVAC) Engineer', 'Mechanical (HVAC) Engineer', 'Sr. Mechanical Engineer (General)', 'Mechanical Engineer (General)',
      'Sr. Electrical Engineer', 'Electrical Engineer',
      'Sr. Plumbing & Drainage Engineer', 'Plumbing & Drainage Engineer', 'Sr. Fire Fighting Engineer', 'Fire Fighting Engineer',
      'MEP Coordinator', 'MEP Draftsman',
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

describe('BIM and Technical positions sit in one group per party', () => {
  const group = (id: string) => COMPANY_ROLE_PICKER_GROUPS.find((g) => g.id === id)!;

  it('every contractor BIM title is under Engineering – BIM & Technical, and under no other group', () => {
    const bim = ['bim_manager', 'bim_lead', 'bim_coordinator', 'civil_bim_coordinator', 'architectural_bim_modeler', 'civil_bim_modeler', 'mep_bim_modeler'];
    for (const r of bim) {
      expect(group('eng_bim').roles, r).toContain(r);
      expect(COMPANY_ROLE_PICKER_GROUPS.filter((g) => (g.roles as readonly string[]).includes(r)).map((g) => g.id), r).toEqual(['eng_bim']);
    }
  });

  it('every subcontractor BIM title is under Subcontractor – BIM & Technical', () => {
    const bim = ['sub_bim_manager', 'sub_bim_lead', 'sub_bim_coordinator', 'sub_civil_bim_coordinator', 'sub_architectural_bim_modeler', 'sub_civil_bim_modeler', 'sub_mep_bim_modeler'];
    for (const r of bim) expect(COMPANY_ROLE_PICKER_GROUPS.filter((g) => (g.roles as readonly string[]).includes(r)).map((g) => g.id), r).toEqual(['sub_bim']);
  });

  it('no BIM title is left behind in the architecture, civil or MEP groups', () => {
    for (const id of ['eng_architecture', 'eng_civil', 'eng_mep', 'sub_architecture', 'sub_civil', 'sub_mep']) {
      expect(group(id).roles.filter((r) => /bim/.test(r)), id).toEqual([]);
    }
  });

  it('Technical Coordinator is offered once, in BIM & Technical, assignable, with the same access as BIM Coordinator', () => {
    const listed = COMPANY_ROLE_PICKER_GROUPS.filter((g) => (g.roles as readonly string[]).includes('technical_coordinator'));
    expect(listed.map((g) => g.id)).toEqual(['eng_bim']);
    expect((ASSIGNABLE_COMPANY_ROLES as readonly string[]).includes('technical_coordinator')).toBe(true);
    expect(COMPANY_ROLE_WEIGHT.technical_coordinator).toBe(COMPANY_ROLE_WEIGHT.bim_coordinator);
    expect(getOrgCategory('technical_coordinator')).toBe(getOrgCategory('bim_coordinator'));
  });
  it('Architectural BIM Coordinator sits once in BIM & Technical with the same access as Civil BIM Coordinator', () => {
    const listed = COMPANY_ROLE_PICKER_GROUPS.filter((g) => (g.roles as readonly string[]).includes('architectural_bim_coordinator'));
    expect(listed.map((g) => g.id)).toEqual(['eng_bim']);
    expect((ASSIGNABLE_COMPANY_ROLES as readonly string[]).includes('architectural_bim_coordinator')).toBe(true);
    expect(COMPANY_ROLE_WEIGHT.architectural_bim_coordinator).toBe(COMPANY_ROLE_WEIGHT.civil_bim_coordinator);
    expect(getOrgCategory('architectural_bim_coordinator')).toBe(getOrgCategory('civil_bim_coordinator'));
  });

  it('Mechanical Engineer (General) sits once in MEP beside the HVAC engineer, with the same access, and plumbing is not duplicated', () => {
    const listed = COMPANY_ROLE_PICKER_GROUPS.filter((g) => (g.roles as readonly string[]).includes('mechanical_engineer_general'));
    expect(listed.map((g) => g.id)).toEqual(['eng_mep']);
    expect(COMPANY_ROLE_WEIGHT.mechanical_engineer_general).toBe(COMPANY_ROLE_WEIGHT.mechanical_engineer);
    expect(getOrgCategory('mechanical_engineer_general')).toBe(getOrgCategory('mechanical_engineer'));
    // plumbing already exists as its own position; no second plumbing role was added
    expect(COMPANY_ROLE_PICKER_GROUPS.filter((g) => (g.roles as readonly string[]).includes('plumbing_engineer'))).toHaveLength(1);
  });
});
