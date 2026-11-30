import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SELF_REQUESTABLE_COMPANY_ROLES, type CompanyRole } from '@engineeringos/types';
import { CategoryRolePicker } from './CategoryRolePicker';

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
    expect(names).toEqual(['Project Manager', 'Construction Manager', 'Project Engineer']);
  });

  it('picks the first role of a newly chosen category', async () => {
    const user = userEvent.setup();
    render(<Harness initial="construction_manager" />);
    await user.click(screen.getByRole('combobox', { name: 'Team' }));
    await user.click(screen.getByRole('option', { name: 'Document Control' }));
    expect(screen.getByTestId('role')).toHaveTextContent('project_document_controller');
  });

  it('does not offer the retired Technical Director role', async () => {
    const user = userEvent.setup();
    render(<Harness initial="bim_manager" />);
    await user.click(screen.getByRole('combobox', { name: 'Role' }));
    const names = screen.getAllByRole('option').map((o) => o.textContent);
    expect(names).toEqual(['BIM Manager', 'Engineering Team Member']);
  });
});
