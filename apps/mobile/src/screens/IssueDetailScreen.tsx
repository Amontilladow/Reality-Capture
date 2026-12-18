import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { IssueActivity } from '@engineeringos/types';
import { colors } from '../theme/colors';
import { Button } from '../components/Button';
import { apiErrorMessage } from '../lib/api';
import { getIssue, getIssueActivities, type IssueDetail } from '../lib/issues.api';
import { classifyRecordError, RECORD_FAILURE_TEXT, type RecordFailure } from '../lib/push/recordErrors';
import { addIssueComment } from '../lib/issues.api';
import { TextField } from '../components/TextField';

// Used from the Today, Issues and Alerts stacks: each registers it as 'IssueDetail' with these params.
type Props = NativeStackScreenProps<{ IssueDetail: { projectId: string; issueId: string } }, 'IssueDetail'>;

const label = (v?: string | null) => (v ? v.replace(/_/g, ' ') : '—');
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

// Read-only view of one issue, loaded through the existing M4OS issue API as the signed-in person. The
// server alone decides whether they may see it; this screen only shows what it returns.
export default function IssueDetailScreen({ route, navigation }: Props) {
  const { projectId, issueId } = route.params;
  const [issue, setIssue] = useState<IssueDetail | null>(null);
  const [activities, setActivities] = useState<IssueActivity[]>([]);
  const [failure, setFailure] = useState<RecordFailure | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      const i = await getIssue(projectId, issueId);
      setIssue(i); setFailure(null);
      // History is secondary: a failure here must not hide the issue itself.
      getIssueActivities(projectId, issueId).then(setActivities).catch(() => setActivities([]));
    } catch (err) {
      setIssue(null); setFailure(classifyRecordError(err));
    }
  }, [projectId, issueId]);

  useEffect(() => { load().finally(() => setLoading(false)); }, [load]);

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false); }

  async function sendComment() {
    const text = comment.trim();
    if (!text) return;
    setSending(true);
    try {
      await addIssueComment(projectId, issueId, text);
      setComment('');
      await load();
    } catch (e) {
      Alert.alert('Comment not sent', apiErrorMessage(e));
    } finally {
      setSending(false);
    }
  }

  if (loading) return <View style={styles.center}><ActivityIndicator color={colors.blueprint} /></View>;

  if (failure || !issue) {
    const t = RECORD_FAILURE_TEXT[failure ?? 'error'];
    return (
      <View style={styles.center}>
        <Text style={styles.failTitle}>{t.title}</Text>
        <Text style={styles.failBody}>{t.body}</Text>
        <View style={styles.failActions}>
          {(failure === 'offline' || failure === 'error') && <Button label="Try again" onPress={() => { setLoading(true); load().finally(() => setLoading(false)); }} />}
          <Button label="Back" variant="secondary" onPress={() => navigation.goBack()} />
        </View>
      </View>
    );
  }

  return (
    <ScrollView style={styles.safe} contentContainerStyle={styles.scroll} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.blueprint} />}>
      <Text style={styles.number}>{issue.issueNumber ?? 'Issue'}</Text>
      <Text style={styles.title}>{issue.title}</Text>
      <View style={styles.chips}>
        <Chip text={label(issue.status)} tone="blue" />
        <Chip text={issue.priority} tone={issue.priority === 'critical' ? 'danger' : issue.priority === 'high' ? 'warn' : 'plain'} />
        <Chip text={label(issue.issueType)} tone="plain" />
        <Chip text={issue.discipline} tone="plain" />
      </View>

      {issue.description ? <Section title="Description"><Text style={styles.text}>{issue.description}</Text></Section> : null}

      <Section title="Details">
        <Row k="Deadline" v={when(issue.deadline)} />
        <Row k="Category" v={label(issue.category)} />
        <Row k="Trade" v={label(issue.trade)} />
        <Row k="Responsible company" v={issue.responsibleCompany ?? '—'} />
        <Row k="Specification" v={issue.specificationRef ?? '—'} />
        <Row k="Created" v={when(issue.createdAt)} />
        <Row k="Updated" v={when(issue.updatedAt)} />
        {issue.closedAt ? <Row k="Closed" v={when(issue.closedAt)} /> : null}
      </Section>

      {issue.tags?.length ? <Section title="Tags"><Text style={styles.text}>{issue.tags.join(', ')}</Text></Section> : null}

      <Section title="History">
        {activities.length === 0 ? <Text style={styles.muted}>No activity recorded.</Text> : activities.slice(0, 30).map((a) => (
          <View key={a.id} style={styles.activity}>
            <Text style={styles.activityHead}>{label(a.activityType)} · {when(a.createdAt as unknown as string)}</Text>
            {a.content ? <Text style={styles.text}>{a.content}</Text> : null}
            {a.fromValue || a.toValue ? <Text style={styles.muted}>{label(a.fromValue)} → {label(a.toValue)}</Text> : null}
          </View>
        ))}
      </Section>
      <Section title="Add a comment">
        <TextField label="Comment" value={comment} onChangeText={setComment} placeholder="Update, question or instruction" multiline style={{ minHeight: 70, textAlignVertical: 'top' }} />
        <Button label="Send comment" onPress={sendComment} loading={sending} disabled={!comment.trim()} />
      </Section>
      <Text style={styles.footnote}>To change status, assign or close this issue, use the M4OS website for now.</Text>
    </ScrollView>
  );
}

function Chip({ text, tone }: { text: string; tone: 'blue' | 'danger' | 'warn' | 'plain' }) {
  return <View style={[styles.chip, tone === 'blue' && styles.chipBlue, tone === 'danger' && styles.chipDanger, tone === 'warn' && styles.chipWarn]}><Text style={styles.chipText}>{text}</Text></View>;
}
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <View style={styles.section}><Text style={styles.sectionTitle}>{title}</Text>{children}</View>;
}
function Row({ k, v }: { k: string; v: string }) {
  return <View style={styles.row}><Text style={styles.k}>{k}</Text><Text style={styles.v}>{v}</Text></View>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.base950 },
  scroll: { padding: 16, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.base950, padding: 28 },
  failTitle: { color: colors.ink100, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  failBody: { color: colors.ink500, fontSize: 13, textAlign: 'center', marginTop: 8, lineHeight: 19 },
  failActions: { alignSelf: 'stretch', gap: 10, marginTop: 24 },
  number: { color: colors.blueprint, fontSize: 12, fontFamily: 'monospace', letterSpacing: 0.5 },
  title: { color: colors.ink100, fontSize: 20, fontWeight: '700', marginTop: 4, lineHeight: 26 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  chip: { borderWidth: 1, borderColor: colors.base600, borderRadius: 4, paddingHorizontal: 8, paddingVertical: 3 },
  chipBlue: { borderColor: colors.blueprint, backgroundColor: 'rgba(79,182,232,0.12)' },
  chipDanger: { borderColor: colors.danger, backgroundColor: 'rgba(248,113,113,0.12)' },
  chipWarn: { borderColor: colors.warn, backgroundColor: 'rgba(251,191,36,0.1)' },
  chipText: { color: colors.ink100, fontSize: 11, textTransform: 'capitalize' },
  section: { marginTop: 22, borderTopWidth: 1, borderTopColor: colors.base700, paddingTop: 14 },
  sectionTitle: { color: colors.ink500, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 8 },
  text: { color: colors.ink300, fontSize: 14, lineHeight: 20 },
  muted: { color: colors.ink500, fontSize: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5, gap: 12 },
  k: { color: colors.ink500, fontSize: 13 },
  v: { color: colors.ink100, fontSize: 13, flexShrink: 1, textAlign: 'right', textTransform: 'capitalize' },
  activity: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.base800 },
  activityHead: { color: colors.ink500, fontSize: 11, textTransform: 'capitalize', marginBottom: 2 },
  footnote: { color: colors.ink500, fontSize: 11, marginTop: 24, textAlign: 'center' },
});
