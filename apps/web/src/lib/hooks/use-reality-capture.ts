import { useQuery } from '@tanstack/react-query';
import { getPlatformOwnerStatus } from '../api/platform-owner.api';

/** Whether this user gets Reality Capture. Presentation only: the API re-checks every request. */
export function useRealityCapture() {
  const q = useQuery({ queryKey: ['platform-owner'], queryFn: getPlatformOwnerStatus, staleTime: 60_000, retry: false });
  return { enabled: q.data?.realityCapture === true, loading: q.isLoading };
}
