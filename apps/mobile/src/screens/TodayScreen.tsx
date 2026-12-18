import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { notificationRoute } from '@engineeringos/types';
import { colors } from '../theme/colors';
import { apiErrorMessage } from '../lib/api';
import { getAgenda, getTodayDeferrals } from '../lib/today/today.api';
import { SOURCE_LABEL, addDays, buildToday, localDate, localTime, relativeTime, type AgendaItem, type TodaySection } from '../lib/today/todayModel';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import type { TodayStackParamList } from '../navigation/RootNavigator';

type Props = NativeStackScreenProps<TodayStackParamList, 'Today'>;
const PRIORITY_COLOR: Record<string, string> = { critical: colors.danger, high: colors.warn, medium: colors.blueprint, low: colors.ink500 };

// Where a tapped item opens. Issues have a native screen; other records open on the M4OS website inside the app,
// using the same address rules as the notification links. Meetings and inspections have no in-app page yet.
const RESOURCE_TYPE: Record<string, string> = { rfi: 'rfi', snag: 'snag_item', qaqc: 'qaqc_record', submittal: 'submittal', task: 'user_task', reminder: 'user_task' };

export default function TodayScreen({ navigation }: Props) {
  const online = useNetworkStatus();
  const [sections, setSections] = useState<TodaySection[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(async () => {
    const t = new Date();
    const today = localDate(t);
    try {
      // 30 days back so unfinished items from earlier days show as overdue.
      const [agenda, deferrals] = await Promise.all([
        getAgenda(localDate(addDays(t, -30)), today),
        getTodayDeferrals(today).catch(() => []),
      ]);
      setSections(buildToday(agenda.items, today, new Set(deferrals.map((d) => d.itemKey))));
      setNow(t);
      setError(null);
    } catch (e) {
      setError(apiErrorMessage(e));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  function open(item: AgendaItem) {
    if (item.source === 'issue' && item.projectId) {
      navigation.navigate('IssueDetail', { projectId: item.projectId, issueId: item.id });
      return;
    }
    const type = RESOURCE_TYPE[item.source];
    const path = type ? notificationRoute(type, item.projectId ?? '', item.id) : null;
    if (path) navigation.navigate('RecordWeb', { path });
  }

  const hhmm = localTime(now);
  const today = localDate(now);
  const heading = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <View style={styles.safe}>
      {!online && <View style={styles.offline}><Text style={styles.offlineText}>Offline: showing what was loaded last</Text></View>}
      {error && <View style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View>}
      <SectionList
        sections={sections}
        keyExtractor={(i) => i.key}
        contentContainerStyle={styles.list}
        stickySectionHeadersEnabled={false}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.blueprint} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListHeaderComponent={<Text style={styles.date}>{heading}</Text>}
        ListEmptyComponent={loading ? <ActivityIndicator color={colors.blueprint} style={{ marginTop: 40 }} /> : (
          <Text style={styles.empty}>Nothing due today. Pull down to refresh.</Text>
        )}
        renderSectionHeader={({ section }) => (
          <Text style={[styles.section, section.key === 'overdue' && styles.sectionLate]}>{section.title} · {section.data.length}</Text>
        )}
        renderItem={({ item, section }) => {
          const rel = section.key === 'upNext' && item.date === today ? relativeTime(item.time, hhmm) : null;
          return (
            <Pressable style={[styles.card, item.done && styles.cardDone]} onPress={() => open(item)}>
              <View style={[styles.bar, { backgroundColor: item.priority ? PRIORITY_COLOR[item.priority] : colors.base500 }]} />
              <View style={styles.body}>
                <Text style={styles.kind}>
                  {SOURCE_LABEL[item.source] ?? item.source}{item.reference ? ` · ${item.reference}` : ''}
                  {item.time ? `  ${item.time}${item.endTime ? `–${item.endTime}` : ''}` : ''}{rel ? `  (${rel})` : ''}
                </Text>
                <Text style={[styles.title, item.done && styles.titleDone]} numberOfLines={2}>{item.title}</Text>
                <Text style={styles.meta} numberOfLines={1}>
                  {[item.projectName, item.location, section.key === 'overdue' ? `due ${item.date}` : null].filter(Boolean).join(' · ')}
                </Text>
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.base950 },
  offline: { backgroundColor: 'rgba(251,191,36,0.15)', paddingVertical: 6, paddingHorizontal: 12 },
  offlineText: { color: colors.warn, fontSize: 12 },
  errorBox: { margin: 12, padding: 10, borderRadius: 4, backgroundColor: 'rgba(248,113,113,0.12)' },
  errorText: { color: colors.danger, fontSize: 13 },
  list: { padding: 12, paddingBottom: 32 },
  date: { color: colors.ink100, fontSize: 20, fontWeight: '700', marginBottom: 4 },
  empty: { color: colors.ink500, textAlign: 'center', marginTop: 40, fontSize: 14 },
  section: { color: colors.ink500, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6, marginTop: 18, marginBottom: 8 },
  sectionLate: { color: colors.danger },
  card: { flexDirection: 'row', backgroundColor: colors.base900, borderRadius: 4, marginBottom: 8, overflow: 'hidden', borderWidth: 1, borderColor: colors.base700 },
  cardDone: { opacity: 0.55 },
  bar: { width: 4 },
  body: { flex: 1, padding: 12 },
  kind: { color: colors.blueprint, fontSize: 11 },
  title: { color: colors.ink100, fontSize: 15, fontWeight: '600', marginTop: 2 },
  titleDone: { textDecorationLine: 'line-through' },
  meta: { color: colors.ink500, fontSize: 12, marginTop: 4 },
});
