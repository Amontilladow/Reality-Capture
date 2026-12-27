import { useQuery } from '@tanstack/react-query';
import { getPlatformOwnerStatus } from '../api/platform-owner.api';
import { platformOwnerKeys } from '../query-keys';

/**
 * The caller's Platform Owner status, shared by every screen that asks. Presentation only: the API re-checks every
 * owner-only request. No retries: anyone but the owner may get an error, and a menu hint is not worth waiting for.
 */
export function usePlatformOwnerStatus() {
  return useQuery({ queryKey: platformOwnerKeys.status(), queryFn: getPlatformOwnerStatus, staleTime: 60_000, retry: false });
}
