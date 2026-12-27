import { useQuery } from '@tanstack/react-query';
import { getMailIntakeStatus } from '../api/mail-intake.api';
import { mailIntakeKeys } from '../query-keys';

/** Whether OpenInbox email intake is on. The API answers 404 while it is off, so a failure is not retried. */
export function useMailIntakeStatus(enabled = true) {
  return useQuery({ queryKey: mailIntakeKeys.status(), queryFn: getMailIntakeStatus, enabled, retry: false, staleTime: 5 * 60_000 });
}
