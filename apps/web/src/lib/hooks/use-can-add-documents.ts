import { useQuery } from '@tanstack/react-query';
import { getCanAddDocuments } from '../api/site-drawings.api';
import { siteDrawingKeys } from '../query-keys';

/**
 * Whether to offer the Documents Hub actions that add something. Only the server knows (role, project role and personal
 * grants), and it checks again on every request. If it cannot be asked, the actions stay: better a refusal than no way in.
 */
export function useCanAddDocuments(projectId: string | undefined): boolean {
  const { data, isError } = useQuery({
    queryKey: siteDrawingKeys.canAdd(projectId), queryFn: () => getCanAddDocuments(projectId!), enabled: Boolean(projectId), retry: false,
  });
  return data?.canAdd ?? isError;
}
