import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { Issue, Project } from '@engineeringos/types';
import { colors } from '../theme/colors';
import { Button } from '../components/Button';
import { apiErrorMessage } from '../lib/api';
import { listProjects } from '../lib/projects.api';
import { listIssues } from '../lib/issues.api';
import { ISSUE_FILTERS, issueListParams, isOverdue, statusLabel, type IssueFilter } from '../lib/issues/issueFilters';
import { useQueuedIssues } from '../hooks/useQueuedIssues';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { processQueue } from '../lib/sync';
import type { IssuesStackParamList } from '../navigation/RootNavigator';

type Props = NativeStackScreenProps<IssuesStackParamList, 'IssuesList'>;
const PER_PAGE = 20;
const PRIORITY_COLOR: Record<string, string> = { critical: colors.danger, high: colors.warn, medium: colors.blueprint, low: colors.ink500 };

export default function IssuesScreen({ navigation }: Props) {
  const online = useNetworkStatus();
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [filter, setFilter] = useState<IssueFilter>('mine');
  const [issues, setIssues] = useState<Issue[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);
  const { items: queued, refresh: refreshQueued } = useQueuedIssues(projectId);

  useEffect(() => {
    listProjects({ perPage: 50 })
      .then((r) => { setProjects(r.data); setProjectId((cur) => cur ?? r.data[0]?.id ?? null); if (!r.data.length) setLoading(false); })
      .catch((e) => { setError(apiErrorMessage(e)); setLoading(false); });
  }, []);

  const load = useCallback(async (pageToLoad: number, replace: boolean) => {
    if (!projectId) return;
    const mine = ++requestId.current; // ignore answers that arrive after the person changed project or filter
    try {
      const res = await listIssues(projectId, issueListParams(filter, pageToLoad, PER_PAGE));
      if (mine !== requestId.current) return;
      setIssues((prev) => (replace ? res.data : [...prev, ...res.data]));
      setPage(pageToLoad);
      setTotalPages((res.meta as { totalPages?: number } | undefined)?.totalPages ?? 1);
      setError(null);
    } catch (e) {
      if (mine === requestId.current) setError(apiErrorMessage(e));
    } finally {
      if (mine === requestId.current) { setLoading(false); setRefreshing(false); }
    }
  }, [projectId, filter]);

  useEffect(() => { setLoading(true); setIssues([]); load(1, true); }, [load]);
  // Coming back from the form: show the saved issue straight away and try to send it.
  useFocusEffect(useCallback(() => { refreshQueued(); processQueue().then(() => { refreshQueued(); }).catch(() => {}); }, [refreshQueued]));

  const now = new Date();
  const project = projects.find((p) => p.id === projectId);

  return (
    <View style={styles.safe}>
      {!online && <View style={styles.offline}><Text style={styles.offlineText}>Offline: new issues are saved and sent when you are back online</Text></View>}

      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {projects.map((p) => (
            <Pressable key={p.id} onPress={() => setProjectId(p.id)} style={[styles.chip, p.id === projectId && styles.chipOn]}>
              <Text style={[styles.chipText, p.id === projectId && styles.chipTextOn]} numberOfLines={1}>{p.name}</Text>
            </Pressable>
          ))}
        </ScrollView>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {ISSUE_FILTERS.map((f) => (
            <Pressable key={f.value} onPress={() => setFilter(f.value)} style={[styles.chip, f.value === filter && styles.chipOn]}>
              <Text style={[styles.chipText, f.value === filter && styles.chipTextOn]}>{f.label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      {error && <View style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View>}

      <FlatList
        data={issues}
        keyExtractor={(i) => i.id}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.blueprint} onRefresh={() => { setRefreshing(true); load(1, true); }} />}
        onEndReachedThreshold={0.4}
        onEndReached={() => { if (!loading && page < totalPages) load(page + 1, false); }}
        ListHeaderComponent={queued.length ? (
          <View style={styles.queuedWrap}>
            {queued.map((q) => (
              <View key={q.id} style={styles.queued}>
                <Text style={styles.queuedTitle} numberOfLines={1}>{String(q.body.title ?? 'New issue')}</Text>
                <Text style={styles.queuedMeta}>
                  {q.status === 'failed' ? `Not sent: ${q.lastError ?? 'will retry'}` : 'Waiting to send'}
                  {q.photoUris.length ? ` · ${q.photoUris.length} photo${q.photoUris.length > 1 ? 's' : ''}` : ''}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        ListEmptyComponent={loading ? <ActivityIndicator color={colors.blueprint} style={{ marginTop: 40 }} /> : (
          <Text style={styles.empty}>{projectId ? 'No issues match this filter.' : 'No projects available.'}</Text>
        )}
        ListFooterComponent={loading || page >= totalPages ? null : <ActivityIndicator color={colors.blueprint} style={{ margin: 16 }} />}
        renderItem={({ item }) => {
          const late = isOverdue(item.deadline, item.status, now);
          return (
            <Pressable style={styles.card} onPress={() => navigation.navigate('IssueDetail', { projectId: item.projectId, issueId: item.id })}>
              <View style={[styles.bar, { backgroundColor: PRIORITY_COLOR[item.priority] ?? colors.ink500 }]} />
              <View style={styles.cardBody}>
                <Text style={styles.number}>{item.issueNumber ?? 'Issue'}</Text>
                <Text style={styles.title} numberOfLines={2}>{item.title}</Text>
                <Text style={styles.meta}>
                  {statusLabel(item.status)} · {item.discipline}
                  {item.deadline ? ` · due ${new Date(item.deadline).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''}
                </Text>
                {late && <Text style={styles.late}>Overdue</Text>}
              </View>
            </Pressable>
          );
        }}
      />

      <View style={styles.footer}>
        <Button
          label="Raise issue"
          disabled={!projectId}
          onPress={() => projectId && navigation.navigate('IssueCreate', { projectId, projectName: project?.name ?? '' })}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.base950 },
  offline: { backgroundColor: 'rgba(251,191,36,0.15)', paddingVertical: 6, paddingHorizontal: 12 },
  offlineText: { color: colors.warn, fontSize: 12 },
  chipRow: { paddingHorizontal: 12, paddingTop: 10, gap: 8 },
  chip: { borderWidth: 1, borderColor: colors.base600, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6, maxWidth: 220 },
  chipOn: { backgroundColor: colors.signal, borderColor: colors.signal },
  chipText: { color: colors.ink300, fontSize: 13 },
  chipTextOn: { color: colors.base950, fontWeight: '700' },
  errorBox: { margin: 12, padding: 10, borderRadius: 4, backgroundColor: 'rgba(248,113,113,0.12)' },
  errorText: { color: colors.danger, fontSize: 13 },
  list: { padding: 12, paddingBottom: 90 },
  queuedWrap: { marginBottom: 8, gap: 8 },
  queued: { borderWidth: 1, borderStyle: 'dashed', borderColor: colors.warn, borderRadius: 4, padding: 10 },
  queuedTitle: { color: colors.ink100, fontSize: 14, fontWeight: '600' },
  queuedMeta: { color: colors.warn, fontSize: 12, marginTop: 2 },
  empty: { color: colors.ink500, textAlign: 'center', marginTop: 40, fontSize: 14 },
  card: { flexDirection: 'row', backgroundColor: colors.base900, borderRadius: 4, marginBottom: 8, overflow: 'hidden', borderWidth: 1, borderColor: colors.base700 },
  bar: { width: 4 },
  cardBody: { flex: 1, padding: 12 },
  number: { color: colors.blueprint, fontSize: 11, fontFamily: 'monospace' },
  title: { color: colors.ink100, fontSize: 15, fontWeight: '600', marginTop: 2 },
  meta: { color: colors.ink500, fontSize: 12, marginTop: 4, textTransform: 'capitalize' },
  late: { color: colors.danger, fontSize: 11, fontWeight: '700', marginTop: 4 },
  footer: { position: 'absolute', left: 12, right: 12, bottom: 12 },
});
