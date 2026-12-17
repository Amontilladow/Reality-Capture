import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors } from '../theme/colors';
import { apiErrorMessage } from '../lib/api';
import {
  listNotifications, markAllNotificationsRead, markNotificationRead, getUnreadCount, type AppNotification,
} from '../lib/notifications.api';
import { groupByDay } from '../lib/push/groupByDay';
import { usePushStore } from '../store/push.store';
import { openNotificationTarget } from '../lib/push/openTarget';

const PER_PAGE = 20;

export default function NotificationsScreen() {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setUnread = usePushStore((s) => s.setUnread);
  const unread = usePushStore((s) => s.unread);
  // A tapped push brings the person here: reload so the new row is on screen.
  const pending = usePushStore((s) => s.pending);

  const refreshUnread = useCallback(() => { getUnreadCount().then((r) => setUnread(r.count)).catch(() => {}); }, [setUnread]);

  const load = useCallback(async (nextPage: number, mode: 'replace' | 'append') => {
    try {
      const res = await listNotifications({ page: nextPage, perPage: PER_PAGE });
      setItems((prev) => (mode === 'append' ? [...prev, ...res.data.filter((n) => !prev.some((p) => p.id === n.id))] : res.data));
      setPage(nextPage);
      setTotalPages(res.meta?.totalPages ?? 1);
      setError(null);
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }, []);

  useEffect(() => { load(1, 'replace').finally(() => setLoading(false)); refreshUnread(); }, [load, refreshUnread, pending]);

  async function onRefresh() {
    setRefreshing(true);
    await load(1, 'replace');
    refreshUnread();
    setRefreshing(false);
  }

  async function onEndReached() {
    if (loading || refreshing || page >= totalPages) return;
    await load(page + 1, 'append');
  }

  async function onOpen(n: AppNotification) {
    if (!n.readAt) {
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)));
      markNotificationRead(n.id).then(refreshUnread).catch(() => {});
    }
    openNotificationTarget({ resourceType: n.resourceType ?? null, resourceId: n.resourceId ?? null, projectId: n.projectId ?? null });
  }

  async function onMarkAll() {
    const before = items;
    setItems((prev) => prev.map((x) => ({ ...x, readAt: x.readAt ?? new Date().toISOString() })));
    try { await markAllNotificationsRead(); setUnread(0); } catch (err) { setItems(before); setError(apiErrorMessage(err)); }
  }

  if (loading) {
    return <View style={styles.center}><ActivityIndicator color={colors.blueprint} /></View>;
  }

  return (
    <SafeAreaView style={styles.safe} edges={['left', 'right']}>
      <View style={styles.bar}>
        <Text style={styles.barText}>{unread > 0 ? `${unread} unread` : 'All caught up'}</Text>
        {unread > 0 && (
          <Pressable onPress={onMarkAll} hitSlop={8}><Text style={styles.link}>Mark all read</Text></Pressable>
        )}
      </View>
      {error && <Text style={styles.error}>{error}</Text>}
      <SectionList
        sections={groupByDay(items)}
        keyExtractor={(n) => n.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.blueprint} />}
        onEndReached={onEndReached}
        onEndReachedThreshold={0.4}
        stickySectionHeadersEnabled={false}
        renderSectionHeader={({ section }) => <Text style={styles.section}>{section.title}</Text>}
        renderItem={({ item }) => (
          <Pressable onPress={() => onOpen(item)} style={({ pressed }) => [styles.row, !item.readAt && styles.rowUnread, pressed && styles.pressed]}>
            <View style={[styles.dot, !item.readAt && styles.dotOn, item.priority === 'critical' && styles.dotCritical]} />
            <View style={styles.rowBody}>
              <Text style={[styles.title, !item.readAt && styles.titleUnread]} numberOfLines={2}>{item.title}</Text>
              {item.body ? <Text style={styles.body} numberOfLines={2}>{item.body}</Text> : null}
              <Text style={styles.meta}>
                {[item.category, new Date(item.createdAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })].filter(Boolean).join(' · ')}
              </Text>
            </View>
          </Pressable>
        )}
        ListEmptyComponent={<Text style={styles.empty}>No notifications yet.</Text>}
        contentContainerStyle={items.length === 0 ? styles.emptyWrap : styles.list}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.base950 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.base950 },
  bar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.base700 },
  barText: { color: colors.ink300, fontSize: 13 },
  link: { color: colors.blueprint, fontSize: 13, fontWeight: '600' },
  error: { color: colors.danger, fontSize: 12, padding: 12 },
  list: { paddingBottom: 24 },
  emptyWrap: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  empty: { color: colors.ink500, fontSize: 14, marginTop: 48 },
  section: { color: colors.ink500, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6, paddingHorizontal: 16, paddingTop: 18, paddingBottom: 6 },
  row: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.base800 },
  rowUnread: { backgroundColor: 'rgba(79,182,232,0.06)' },
  pressed: { backgroundColor: colors.base800 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 6, backgroundColor: 'transparent' },
  dotOn: { backgroundColor: colors.blueprint },
  dotCritical: { backgroundColor: colors.danger },
  rowBody: { flex: 1 },
  title: { color: colors.ink300, fontSize: 14 },
  titleUnread: { color: colors.ink100, fontWeight: '600' },
  body: { color: colors.ink500, fontSize: 12, marginTop: 2, lineHeight: 17 },
  meta: { color: colors.ink500, fontSize: 11, marginTop: 4, textTransform: 'capitalize' },
});
