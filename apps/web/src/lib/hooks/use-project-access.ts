import { useQuery } from '@tanstack/react-query';
import { PROJECT_CAPABILITIES, type ProjectCapabilities } from '@engineeringos/types';
import { getProjectAccess } from '../api/project-access.api';
import { projectKeys } from '../query-keys';

const all = (value: boolean) => Object.fromEntries(PROJECT_CAPABILITIES.map((c) => [c, value])) as ProjectCapabilities;
const NONE = all(false);
const ALL = all(true);

/**
 * Which actions to offer on this project. Only the server knows (role, project role and personal grants), and it checks
 * again on every request. Nothing is offered until it answers; if it cannot be asked, everything is: better a refusal
 * than no way in.
 */
export function useProjectAccess(projectId: string | null | undefined): ProjectCapabilities {
  const { data, isError } = useQuery({
    queryKey: projectKeys.myAccess(projectId), queryFn: () => getProjectAccess(projectId!), enabled: Boolean(projectId), retry: false,
  });
  return data ?? (isError ? ALL : NONE);
}
