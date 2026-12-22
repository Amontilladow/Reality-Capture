import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const m = vi.hoisted(() => ({
  getEmployeeProfile: vi.fn(), getProjectDirectors: vi.fn(), getRequestMeta: vi.fn(), getRoleHolders: vi.fn(),
  saveEmployeeProfile: vi.fn(), setProjectDirectors: vi.fn(), setRoleHolders: vi.fn(),
  listProjects: vi.fn(), listUsers: vi.fn(), showToast: vi.fn(),
}));
vi.mock('../../lib/api/requests.api', () => ({
  getEmployeeProfile: m.getEmployeeProfile, getProjectDirectors: m.getProjectDirectors, getRequestMeta: m.getRequestMeta,
  getRoleHolders: m.getRoleHolders, saveEmployeeProfile: m.saveEmployeeProfile, setProjectDirectors: m.setProjectDirectors,
  setRoleHolders: m.setRoleHolders,
}));
vi.mock('../../lib/api/projects.api', () => ({ listProjects: m.listProjects }));
vi.mock('../../lib/api/users.api', () => ({ listUsers: m.listUsers }));
vi.mock('../../store/toast.store', () => ({ showToast: m.showToast }));
vi.mock('./SignatureUpload', () => ({ SignatureCard: () => <div>signature card</div> }));
import { RequestsSettings } from './RequestsSettings';

function renderIt(isAdmin: boolean) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}><RequestsSettings isAdmin={isAdmin} /></QueryClientProvider>);
}

const users = [{ id: 'u1', firstName: 'Sara', lastName: 'Ali', email: 'sara@x.com' }, { id: 'u2', firstName: 'Omar', lastName: 'Q', email: 'omar@x.com' }];

describe('RequestsSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.getRequestMeta.mockResolvedValue({ myRoles: [] });
    m.listUsers.mockResolvedValue({ data: users });
    m.getRoleHolders.mockResolvedValue({
      roles: { hr_manager: 'HR manager', operations_manager: 'Operations manager' },
      holders: [{ roleKey: 'hr_manager', email: 'hr@x.com', userId: 'u9' }, { roleKey: 'operations_manager', email: 'ops@x.com', userId: null }],
    });
    m.listProjects.mockResolvedValue({ data: [{ id: 'p1', name: 'Yamm Villas' }] });
    m.getProjectDirectors.mockResolvedValue([{ userId: 'u2' }]);
    m.getEmployeeProfile.mockResolvedValue({ employeeNo: 'E-12', designation: 'Engineer' });
    m.saveEmployeeProfile.mockResolvedValue({});
    m.setRoleHolders.mockResolvedValue({});
    m.setProjectDirectors.mockResolvedValue({});
  });

  it('a regular user sees only the signature card', async () => {
    renderIt(false);
    await waitFor(() => expect(m.getRequestMeta).toHaveBeenCalled());
    expect(screen.getByText('signature card')).toBeInTheDocument();
    expect(screen.queryByText('Employee details (HR)')).not.toBeInTheDocument();
    expect(screen.queryByText('Who approves what')).not.toBeInTheDocument();
  });

  it('an HR manager sees employee details but not admin sections', async () => {
    m.getRequestMeta.mockResolvedValue({ myRoles: ['hr_admin_manager'] });
    renderIt(false);
    expect(await screen.findByText('Employee details (HR)')).toBeInTheDocument();
    expect(screen.queryByText('Who approves what')).not.toBeInTheDocument();
    expect(screen.queryByText('Projects Director per project')).not.toBeInTheDocument();
  });

  it('loads and saves an employee profile', async () => {
    renderIt(true);
    await userEvent.click(await screen.findByRole('combobox', { name: 'Employee' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Sara Ali (sara@x.com)' }));
    await waitFor(() => expect(screen.getByLabelText('Employee no.')).toHaveValue('E-12'));
    await userEvent.type(screen.getByLabelText('Mobile'), '0501234567');
    await userEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    await waitFor(() => expect(m.saveEmployeeProfile).toHaveBeenCalledWith('u1', {
      employeeNo: 'E-12', designation: 'Engineer', department: '', trade: '', joinDate: '', mobile: '0501234567',
    }));
    expect(m.showToast).toHaveBeenCalledWith('Employee details saved', 'success');
  });

  it('shows role holders, flags emails with no account, and saves a split list', async () => {
    renderIt(true);
    const hr = await screen.findByLabelText('HR manager');
    expect(hr).toHaveValue('hr@x.com');
    expect(screen.getByText('No account yet for ops@x.com')).toBeInTheDocument();
    await userEvent.clear(hr);
    await userEvent.type(hr, 'a@x.com; b@x.com,  c@x.com');
    const saveButtons = screen.getAllByRole('button', { name: 'Save' });
    // no employee picked yet, so the first Save belongs to the HR manager row
    await userEvent.click(saveButtons[0]);
    await waitFor(() => expect(m.setRoleHolders).toHaveBeenCalledWith('hr_manager', ['a@x.com', 'b@x.com', 'c@x.com']));
    expect(m.showToast).toHaveBeenCalledWith('Saved', 'success');
  });

  it('shows the error when saving role holders fails', async () => {
    m.setRoleHolders.mockRejectedValue(new Error('Bad email'));
    renderIt(true);
    await screen.findByLabelText('HR manager');
    await userEvent.click(screen.getAllByRole('button', { name: 'Save' })[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent('Bad email');
  });

  it('picks project directors with the current ones ticked', async () => {
    renderIt(true);
    await userEvent.click(await screen.findByRole('combobox', { name: 'Project' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Yamm Villas' }));
    const omar = await screen.findByRole('checkbox', { name: 'Omar Q' });
    await waitFor(() => expect(omar).toBeChecked());
    await userEvent.click(screen.getByRole('checkbox', { name: 'Sara Ali' }));
    await userEvent.click(omar);
    const saves = screen.getAllByRole('button', { name: 'Save' });
    await userEvent.click(saves[saves.length - 1]);
    await waitFor(() => expect(m.setProjectDirectors).toHaveBeenCalledWith('p1', ['u1']));
  });
});
