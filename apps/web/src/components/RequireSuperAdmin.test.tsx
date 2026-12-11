import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { RequireSuperAdmin } from './RequireSuperAdmin';
import { useAuthStore } from '../store/auth.store';

const setRole = (companyRole: string) => useAuthStore.setState({ user: { id: 'u', email: 'a@x.co', companyId: 'c', companyRole, firstName: 'A', lastName: 'B', pendingApproval: false } as never });
function renderAt() {
  return render(
    <MemoryRouter initialEntries={['/projects/workforce']}>
      <Routes>
        <Route path="/projects/workforce" element={<RequireSuperAdmin><div>secret page</div></RequireSuperAdmin>} />
        <Route path="/projects" element={<div>project list</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('RequireSuperAdmin', () => {
  beforeEach(() => setRole('super_admin'));
  it('lets a super admin in', () => { renderAt(); expect(screen.getByText('secret page')).toBeInTheDocument(); });
  it.each(['company_admin', 'engineering_manager', 'bim_coordinator'])('sends %s back to the project list', (role) => {
    setRole(role); renderAt(); expect(screen.getByText('project list')).toBeInTheDocument(); expect(screen.queryByText('secret page')).toBeNull();
  });
});
