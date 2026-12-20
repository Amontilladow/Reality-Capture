import { CommonActions } from '@react-navigation/native';
import { navigationRef } from '../../navigation/ref';
import { resolveTarget, isSafeTarget, type PushData, type PushTarget } from './pushTarget';

// Opens what a notification is about, inside the app: a native screen for issues, the exact M4OS web page in the
// in-app viewer for everything else. Access is decided by the server when the record loads, never by the payload.
export function openTarget(target: PushTarget): boolean {
  if (!navigationRef.isReady()) return false;
  if (target.kind === 'center') {
    navigationRef.dispatch(CommonActions.navigate({ name: 'NotificationsTab', params: { screen: 'Notifications' } }));
    return true;
  }
  navigationRef.dispatch(CommonActions.navigate({
    name: 'NotificationsTab',
    params: target.kind === 'issue'
      ? { screen: 'IssueDetail', params: { projectId: target.projectId, issueId: target.issueId } }
      : { screen: 'RecordWeb', params: { path: target.path } },
  }));
  return true;
}

export function openNotificationTarget(d: Pick<PushData, 'resourceType' | 'resourceId' | 'projectId'>): void {
  if (!isSafeTarget({ notificationId: null, ...d })) return;
  openTarget(resolveTarget(d));
}
