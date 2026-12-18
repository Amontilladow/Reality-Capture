import { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { colors } from '../theme/colors';
import { Button } from '../components/Button';
import { useAuthStore } from '../store/auth.store';
import { logout as apiLogout } from '../lib/auth.api';
import { useSyncQueue } from '../hooks/useSyncQueue';
import {
  getPreferences, updatePreferences, listMobileDevices, revokeMobileDevice, allowMobileDevice,
  type MobilePushDevice, type MobilePushPreview,
} from '../lib/notifications.api';
import { currentPushStatus, disablePush, enablePush, getInstallationId, setPushOptOut, type PushStatus } from '../lib/push/registration';

const PREVIEW_LABELS: Record<MobilePushPreview, string> = {
  generic: 'Hidden',
  title: 'Title only',
  full: 'Full text',
};

export default function ProfileScreen() {
  const user = useAuthStore((s) => s.user);
  const refreshToken = useAuthStore((s) => s.refreshToken);
  const clear = useAuthStore((s) => s.clear);
  const navigation = useNavigation<{ navigate: (screen: 'History' | 'Sync') => void }>();
  const { counts } = useSyncQueue();
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      // Stop push to this phone for this account before the session goes away.
      await disablePush();
      if (refreshToken) await apiLogout(refreshToken).catch(() => {});
    } finally {
      await clear();
      setLoggingOut(false);
    }
  }

  const pendingTotal = counts.pending + counts.uploading + counts.failed;

  const [pushStatus, setPushStatus] = useState<PushStatus>('off');
  const [preview, setPreview] = useState<MobilePushPreview>('generic');
  const [devices, setDevices] = useState<MobilePushDevice[]>([]);
  const [thisInstall, setThisInstall] = useState<string | null>(null);
  const [pushError, setPushError] = useState<string | null>(null);

  const loadPush = useCallback(async () => {
    setPushStatus(user ? await currentPushStatus(user.id) : 'off');
    setThisInstall(await getInstallationId());
    getPreferences().then((p) => setPreview(p.mobilePushPreview ?? 'generic')).catch(() => {});
    listMobileDevices().then(setDevices).catch(() => {});
  }, [user]);
  useEffect(() => { loadPush(); }, [loadPush]);

  async function togglePush(on: boolean) {
    setPushError(null);
    if (!user) return;
    if (!on) {
      await setPushOptOut(user.id, true);
      await disablePush();
    } else {
      // The person turning it on is the one action allowed to re-enrol a phone they removed earlier.
      const status = await enablePush({ userId: user.id, askPermission: true, explicit: true });
      if (status === 'blocked') setPushError('An administrator blocked this phone. Ask an administrator to allow it again.');
      if (status === 'denied') setPushError('Notifications are blocked for M4OS in your phone settings.');
      if (status === 'unavailable') setPushError('Phone notifications are not set up for this company yet.');
      if (status === 'unsupported') setPushError('Phone notifications need a real phone, not an emulator.');
    }
    await loadPush();
  }

  async function changePreview(next: MobilePushPreview) {
    setPreview(next);
    try { await updatePreferences({ mobilePushPreview: next }); } catch { setPushError('Could not save the preview setting.'); loadPush(); }
  }

  function removeDevice(d: MobilePushDevice) {
    const here = d.installationId === thisInstall;
    Alert.alert('Remove this phone?', `${d.deviceName ?? 'This phone'} will stop receiving M4OS notifications.${here ? ' You can switch it on again at any time.' : ''}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: async () => {
        // This phone: switch it off locally and delete its server entry; it can be switched on again later.
        // Another phone: mark it removed on the server, so it cannot quietly re-register itself.
        if (here && user) { await setPushOptOut(user.id, true); await disablePush(); }
        else await revokeMobileDevice(d.id).catch(() => setPushError('Could not remove the phone.'));
        loadPush();
      } },
    ]);
  }

  async function allowAgain(d: MobilePushDevice) {
    await allowMobileDevice(d.id).catch(() => setPushError('Could not allow the phone again.'));
    loadPush();
  }

  return (
    <SafeAreaView style={styles.safe} edges={['left', 'right']}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>
            {(user?.firstName?.[0] ?? '') + (user?.lastName?.[0] ?? '')}
          </Text>
        </View>
        <Text style={styles.name}>{user?.firstName} {user?.lastName}</Text>
        <Text style={styles.email}>{user?.email}</Text>
        <Text style={styles.role}>{(user?.companyRole ?? '').replace(/_/g, ' ')}</Text>

        {pendingTotal > 0 && (
          <View style={styles.warningBox}>
            <Text style={styles.warningText}>
              {pendingTotal} capture{pendingTotal === 1 ? '' : 's'} still syncing. Signing out won't lose them —
              they'll finish uploading next time you're signed in and online.
            </Text>
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Phone notifications</Text>
          <View style={styles.rowBetween}>
            <Text style={styles.rowLabel}>Notify this phone</Text>
            <Switch value={pushStatus === 'on'} onValueChange={togglePush} disabled={pushStatus === 'unsupported'} />
          </View>
          {pushStatus === 'removed' && <Text style={styles.deviceMeta}>This phone was removed from your account. Switch on to use it again.</Text>}
          {pushStatus === 'blocked' && <Text style={styles.errorText}>An administrator blocked this phone. Ask an administrator to allow it again.</Text>}
          {pushStatus === 'denied' && (
            <Pressable onPress={() => Linking.openSettings()}><Text style={styles.link}>Allow notifications in phone settings</Text></Pressable>
          )}
          {pushError && <Text style={styles.errorText}>{pushError}</Text>}
          <Text style={[styles.rowLabel, { marginTop: 14 }]}>Lock screen shows</Text>
          <View style={styles.segment}>
            {(Object.keys(PREVIEW_LABELS) as MobilePushPreview[]).map((k) => (
              <Pressable key={k} onPress={() => changePreview(k)} style={[styles.segItem, preview === k && styles.segItemOn]}>
                <Text style={[styles.segText, preview === k && styles.segTextOn]}>{PREVIEW_LABELS[k]}</Text>
              </Pressable>
            ))}
          </View>
          {devices.length > 0 && <Text style={[styles.rowLabel, { marginTop: 14 }]}>{devices.some((d) => d.userId !== user?.id) ? 'Company phones' : 'Your phones'}</Text>}
          {devices.map((d) => (
            <View key={d.id} style={styles.deviceRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.deviceName}>{d.deviceName ?? (d.platform === 'ios' ? 'iPhone' : 'Android phone')}{d.installationId === thisInstall ? ' (this phone)' : ''}</Text>
                <Text style={styles.deviceMeta}>{d.platform}{d.revokedAt ? (d.revokedByAdmin ? ' · blocked by an administrator' : ' · removed') : d.enabled ? '' : ' · off'}{d.lastError ? ' · last delivery failed' : ''}</Text>
              </View>
              {d.revokedAt
                ? (d.revokedByAdmin ? <Pressable onPress={() => allowAgain(d)} hitSlop={8}><Text style={styles.link}>Allow again</Text></Pressable> : null)
                : <Pressable onPress={() => removeDevice(d)} hitSlop={8}><Text style={styles.removeText}>Remove</Text></Pressable>}
            </View>
          ))}
        </View>

        <Button label="Capture history" variant="secondary" onPress={() => navigation.navigate('History')} style={styles.navButton} />
        <Button label={`Sync status${counts.pending + counts.failed > 0 ? ` (${counts.pending + counts.failed} waiting)` : ''}`} variant="secondary" onPress={() => navigation.navigate('Sync')} style={styles.navButton} />

        <Button
          label={loggingOut ? 'Signing out…' : 'Sign out'}
          variant="danger"
          onPress={handleLogout}
          loading={loggingOut}
          style={styles.logoutButton}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.base950 },
  scroll: { padding: 24, alignItems: 'center' },
  avatar: {
    width: 72, height: 72, borderRadius: 36, backgroundColor: 'rgba(79,182,232,0.15)', borderWidth: 1,
    borderColor: colors.blueprint, alignItems: 'center', justifyContent: 'center', marginBottom: 16,
  },
  avatarText: { color: colors.blueprint, fontSize: 24, fontWeight: '700', fontFamily: 'monospace' },
  name: { color: colors.ink100, fontSize: 18, fontWeight: '700' },
  email: { color: colors.ink500, fontSize: 13, marginTop: 4 },
  role: { color: colors.ink300, fontSize: 11, marginTop: 8, textTransform: 'uppercase', letterSpacing: 0.5 },
  warningBox: {
    marginTop: 28, backgroundColor: 'rgba(251,191,36,0.1)', borderWidth: 1, borderColor: 'rgba(251,191,36,0.3)',
    borderRadius: 6, padding: 14,
  },
  warningText: { color: colors.warn, fontSize: 12, lineHeight: 18 },
  section: { alignSelf: 'stretch', marginTop: 28, borderTopWidth: 1, borderTopColor: colors.base700, paddingTop: 20 },
  sectionTitle: { color: colors.ink100, fontSize: 15, fontWeight: '700', marginBottom: 12 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowLabel: { color: colors.ink300, fontSize: 13 },
  link: { color: colors.blueprint, fontSize: 13, marginTop: 8 },
  errorText: { color: colors.danger, fontSize: 12, marginTop: 8 },
  segment: { flexDirection: 'row', marginTop: 8, borderWidth: 1, borderColor: colors.base600, borderRadius: 6, overflow: 'hidden' },
  segItem: { flex: 1, paddingVertical: 8, alignItems: 'center' },
  segItemOn: { backgroundColor: 'rgba(79,182,232,0.18)' },
  segText: { color: colors.ink500, fontSize: 12 },
  segTextOn: { color: colors.blueprint, fontWeight: '600' },
  deviceRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.base800 },
  deviceName: { color: colors.ink100, fontSize: 13 },
  deviceMeta: { color: colors.ink500, fontSize: 11, marginTop: 2 },
  removeText: { color: colors.danger, fontSize: 12 },
  navButton: { marginTop: 12, alignSelf: 'stretch' },
  logoutButton: { marginTop: 32, alignSelf: 'stretch' },
});
