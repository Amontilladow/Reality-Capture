import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { listProjects } from '../../lib/api/projects.api';

const KEY = 'm4os.lastProject';
const remembered = () => { try { return window.localStorage.getItem(KEY); } catch { return null; } };

/** The project whose pages the menu lists: the one in view, otherwise the last one opened, otherwise the first. */
export function useMenuProject(current: string | undefined): { id?: string; name?: string } {
  useEffect(() => {
    if (current) try { window.localStorage.setItem(KEY, current); } catch { /* private browsing */ }
  }, [current]);
  // Same list and cache as the project switcher (useProjectContext).
  const projects = useQuery({ queryKey: ['projects-switcher'], queryFn: () => listProjects({ perPage: 100 }) }).data?.data ?? [];
  if (current) return { id: current };
  // Only a project this person can still see: the remembered one may be someone else's on a shared computer.
  const last = remembered();
  const project = projects.find((p) => p.id === last) ?? projects[0];
  return { id: project?.id, name: project?.name };
}
