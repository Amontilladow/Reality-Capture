import { useQuery } from '@tanstack/react-query';
import type { DocumentHubPermissions } from '@engineeringos/types';
import { getDocumentPermissions } from '../api/site-drawings.api';
import { siteDrawingKeys } from '../query-keys';

const all = (v: boolean): DocumentHubPermissions => ({ add: v, edit: v, editDetails: v, changeContractor: v, approve: v, delete: v });

/**
 * Which Documents Hub actions to offer. Only the server knows (role, project role and personal grants), and it checks
 * again on every request. If it cannot be asked, the actions stay: better a refusal than no way in.
 */
export function useDocumentPermissions(projectId: string | undefined): DocumentHubPermissions {
  const { data, isError } = useQuery({
    queryKey: siteDrawingKeys.permissions(projectId), queryFn: () => getDocumentPermissions(projectId!), enabled: Boolean(projectId), retry: false,
  });
  return data ?? all(isError);
}
