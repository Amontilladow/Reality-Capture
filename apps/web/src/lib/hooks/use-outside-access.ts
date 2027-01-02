import { useQuery } from '@tanstack/react-query';
import { isOutsideParty, type ModuleAccess } from '@engineeringos/types';
import { getModuleAccess } from '../api/project-access.api';
import { projectKeys } from '../query-keys';
import { useAuthStore } from '../../store/auth.store';

/** An outside party's modules on a project; null for the main contractor. Nothing is offered until the server answers. */
export function useOutsideAccess(projectId: string | null | undefined): ModuleAccess | null {
  const user = useAuthStore((s) => s.user);
  const { data, isSuccess } = useQuery({
    queryKey: projectKeys.moduleAccess(projectId), queryFn: () => getModuleAccess(projectId!),
    enabled: Boolean(projectId) && Boolean(user) && user?.companyRole !== 'super_admin', retry: false,
  });
  if (data) return data.modules;
  return !isSuccess && isOutsideParty(user?.companyRole) ? {} : null;
}
