import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

vi.mock('../../lib/api/users.api', () => ({ setOnboardingCompleted: vi.fn().mockResolvedValue(undefined) }));

import { OnboardingFlow } from './OnboardingFlow';
import { useAuthStore } from '../../store/auth.store';
import { setOnboardingCompleted } from '../../lib/api/users.api';

const Where = () => <div data-testid="where">{useLocation().pathname}</div>;
const user = { id: 'u1', email: 'a@b.co', companyId: 'c1', companyRole: 'engineering_manager', firstName: 'Moe', lastName: 'X', pendingApproval: false, onboardingCompleted: false } as never;

function mount() {
  useAuthStore.setState({ user });
  return render(<MemoryRouter initialEntries={['/projects']}><OnboardingFlow /><Where /></MemoryRouter>);
}
const clickThroughToLastStep = () => { for (let i = 0; i < 20 && !screen.queryByText(/Finish & Open Help Centre/); i++) fireEvent.click(screen.getByRole('button', { name: 'Next' })); };

describe('OnboardingFlow -> Help & training', () => {
  let open: ReturnType<typeof vi.fn>;
  beforeEach(() => { open = vi.fn().mockReturnValue(null); vi.stubGlobal('open', open); vi.mocked(setOnboardingCompleted).mockClear(); });
  afterEach(() => { vi.unstubAllGlobals(); useAuthStore.setState({ user: null }); });

  it('"Finish & Open Help Centre" opens Help in a new tab with noopener,noreferrer, completes onboarding, and leaves the app tab where it was', () => {
    mount(); clickThroughToLastStep();
    fireEvent.click(screen.getByText(/Finish & Open Help Centre/));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('/projects/help', '_blank', 'noopener,noreferrer');
    expect(setOnboardingCompleted).toHaveBeenCalledWith('u1', true);
    expect(useAuthStore.getState().user?.onboardingCompleted).toBe(true);
    expect(screen.getByTestId('where').textContent).toBe('/projects'); // original tab not navigated away
  });

  it('Skip completes onboarding without opening anything or navigating', () => {
    mount(); fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(open).not.toHaveBeenCalled();
    expect(setOnboardingCompleted).toHaveBeenCalledWith('u1', true);
    expect(screen.getByTestId('where').textContent).toBe('/projects');
  });

  it('Next / Back step navigation is unchanged', () => {
    mount();
    expect(screen.getByText(/Step 1 of/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText(/Step 2 of/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText(/Step 1 of/)).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
  });
});
