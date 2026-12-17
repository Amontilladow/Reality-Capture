import { Alert, Linking } from 'react-native';
import { WEB_BASE_URL } from '../config';
import { resolveTarget, isSafeTarget, webUrl, type PushData } from './pushTarget';

// Opens what a notification is about. The phone app has no native record screens yet, so a record opens on
// the exact M4OS web page the web bell would open; the API still checks the person's access there. A record
// the person cannot see, or that was deleted, is reported by that page. With nothing to open, nothing happens.
export function openWebPath(path: string): void {
  Linking.openURL(webUrl(WEB_BASE_URL, path)).catch(() => {
    Alert.alert('Could not open the record', 'Open M4OS in your browser and look for it in the project.');
  });
}

export function openNotificationTarget(d: Pick<PushData, 'resourceType' | 'resourceId' | 'projectId'>): void {
  if (!isSafeTarget({ notificationId: null, ...d })) return;
  const target = resolveTarget(d);
  if (target.kind === 'web') openWebPath(target.path);
}
