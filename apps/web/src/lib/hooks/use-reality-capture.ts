import { usePlatformOwnerStatus } from './use-platform-owner';

/** Whether this user gets Reality Capture. Presentation only: the API re-checks every request. */
export function useRealityCapture() {
  const q = usePlatformOwnerStatus();
  return { enabled: q.data?.realityCapture === true, loading: q.isLoading };
}
