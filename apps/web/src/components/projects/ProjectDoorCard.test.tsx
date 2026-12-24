import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Project } from '@engineeringos/types';
import { ProjectDoorCard } from './ProjectDoorCard';

vi.mock('../../lib/api/projects.api', () => ({ uploadProjectCover: vi.fn(), removeProjectCover: vi.fn() }));

const project = {
  id: 'p1', companyId: 'c', name: 'Yamm Beach Villas', code: 'YBV', city: 'Abu Dhabi', status: 'active',
  settings: {}, createdBy: 'u', createdAt: '', updatedAt: '', openIssueCount: 3, memberCount: 8,
} as unknown as Project;

function renderDoor(canSetPhoto = false, p: Project = project) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/projects']}>
        <Routes>
          <Route path="/projects" element={<ProjectDoorCard project={p} canSetPhoto={canSetPhoto} />} />
          <Route path="/projects/:id" element={<div>Inside the project</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ProjectDoorCard', () => {
  it('is one clear link into the project, with a visible enter hint', () => {
    renderDoor();
    const door = screen.getByRole('link', { name: 'Enter project Yamm Beach Villas' });
    expect(door.getAttribute('href')).toBe('/projects/p1');
    expect(screen.getByText('Tap to enter')).toBeTruthy();
    expect(screen.getByText(/3 open issues · 8 members/)).toBeTruthy();
  });

  it('opens the doors on tap, then the project', () => {
    vi.useFakeTimers();
    renderDoor();
    const door = screen.getByTestId('project-door');
    fireEvent.click(door);
    expect(door.getAttribute('data-open')).toBe('true');
    act(() => { vi.advanceTimersByTime(600); });
    expect(screen.getByText('Inside the project')).toBeTruthy();
    vi.useRealTimers();
  });

  it('uses the project photo when one is set', () => {
    const { container } = renderDoor(false, { ...project, coverImageUrl: 'https://files.example/cover.jpg' } as Project);
    const photos = container.querySelectorAll<HTMLElement>('.door-photo');
    expect(photos).toHaveLength(2);
    expect(photos[0].style.backgroundImage).toContain('https://files.example/cover.jpg');
    // A blurred copy behind each half fills any band left by a wide photo shown at full width.
    const fills = container.querySelectorAll<HTMLElement>('.door-photo-fill');
    expect(fills).toHaveLength(2);
    expect(fills[1].style.backgroundImage).toContain('https://files.example/cover.jpg');
  });

  it('offers Set photo only when allowed (super admin)', () => {
    const { unmount } = renderDoor(false);
    expect(screen.queryByTestId('project-cover-button')).toBeNull();
    unmount();
    renderDoor(true);
    expect(screen.getByTestId('project-cover-button').textContent).toBe('Set photo');
  });
});
