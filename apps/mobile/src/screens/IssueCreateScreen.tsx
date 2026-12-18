import { useMemo, useState } from 'react';
import { Alert, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { colors } from '../theme/colors';
import { Button } from '../components/Button';
import { TextField } from '../components/TextField';
import {
  DISCIPLINES, ISSUE_TYPES, PRIORITIES, defaultDeadline, emptyDraft, toCreateBody, toDateString, validateDraft,
  type IssueDraft,
} from '../lib/issues/issueDraft';
import { MAX_ISSUE_PHOTOS, enqueueIssue } from '../lib/issues/issueQueue';
import { processQueue } from '../lib/sync';
import type { IssuesStackParamList } from '../navigation/RootNavigator';

type Props = NativeStackScreenProps<IssuesStackParamList, 'IssueCreate'>;

export default function IssueCreateScreen({ route, navigation }: Props) {
  const { projectId, projectName } = route.params;
  const now = useMemo(() => new Date(), []);
  const [draft, setDraft] = useState<IssueDraft>(() => emptyDraft(now));
  const [deadlineEdited, setDeadlineEdited] = useState(false);
  const [photos, setPhotos] = useState<string[]>([]);
  const [errors, setErrors] = useState<ReturnType<typeof validateDraft>>({});
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof IssueDraft>(k: K, v: IssueDraft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  // Until the person types a deadline themselves, it follows the priority.
  const setPriority = (p: IssueDraft['priority']) => setDraft((d) => ({ ...d, priority: p, deadline: deadlineEdited ? d.deadline : defaultDeadline(now, p) }));

  async function addPhoto(source: 'camera' | 'library') {
    if (photos.length >= MAX_ISSUE_PHOTOS) return Alert.alert('Photo limit', `You can add up to ${MAX_ISSUE_PHOTOS} photos.`);
    const perm = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return Alert.alert('Permission needed', source === 'camera' ? 'Allow camera access to take a photo.' : 'Allow photo access to pick a photo.');
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.7 };
    const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync({ ...opts, allowsMultipleSelection: true });
    if (res.canceled) return;
    setPhotos((p) => [...p, ...res.assets.map((a) => a.uri)].slice(0, MAX_ISSUE_PHOTOS));
  }

  async function save() {
    const found = validateDraft(draft, toDateString(new Date()));
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    try {
      await enqueueIssue(projectId, toCreateBody(draft), photos);
      processQueue().catch(() => {}); // sends now when online; otherwise it waits in the queue
      navigation.goBack();
    } catch (e) {
      Alert.alert('Could not save the issue', e instanceof Error ? e.message : 'Please try again.');
      setSaving(false);
    }
  }

  return (
    <KeyboardAvoidingView style={styles.safe} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <Text style={styles.project}>{projectName}</Text>
        <TextField label="Title" value={draft.title} onChangeText={(t) => set('title', t)} placeholder="What is the problem?" error={errors.title} maxLength={500} />
        <TextField label="Description" value={draft.description} onChangeText={(t) => set('description', t)} placeholder="Where, what, how bad (optional)" multiline style={styles.multiline} />

        <Text style={styles.label}>Type</Text>
        <View style={styles.wrap}>{ISSUE_TYPES.map((t) => <Choice key={t.value} text={t.label} on={draft.issueType === t.value} onPress={() => set('issueType', t.value)} />)}</View>

        <Text style={styles.label}>Discipline</Text>
        <View style={styles.wrap}>{DISCIPLINES.map((d) => <Choice key={d} text={d} on={draft.discipline === d} onPress={() => set('discipline', d)} />)}</View>

        <Text style={styles.label}>Priority</Text>
        <View style={styles.wrap}>{PRIORITIES.map((p) => <Choice key={p.value} text={p.label} on={draft.priority === p.value} onPress={() => setPriority(p.value)} />)}</View>

        <TextField label="Deadline (YYYY-MM-DD)" value={draft.deadline} onChangeText={(t) => { setDeadlineEdited(true); set('deadline', t); }} keyboardType="numbers-and-punctuation" error={errors.deadline} maxLength={10} />

        <Text style={styles.label}>Photos ({photos.length}/{MAX_ISSUE_PHOTOS})</Text>
        <View style={styles.wrap}>
          {photos.map((uri) => (
            <Pressable key={uri} onPress={() => setPhotos((p) => p.filter((x) => x !== uri))}>
              <Image source={{ uri }} style={styles.thumb} />
              <Text style={styles.remove}>Remove</Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.row}>
          <Button label="Take photo" variant="secondary" onPress={() => addPhoto('camera')} style={styles.flex} />
          <Button label="From library" variant="secondary" onPress={() => addPhoto('library')} style={styles.flex} />
        </View>

        <Button label="Save issue" onPress={save} loading={saving} style={styles.save} />
        <Text style={styles.hint}>The issue is saved on this phone first and sent as soon as there is a connection.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Choice({ text, on, onPress }: { text: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.choice, on && styles.choiceOn]}>
      <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.base950 },
  scroll: { padding: 16, paddingBottom: 48 },
  project: { color: colors.blueprint, fontSize: 12, marginBottom: 14, fontFamily: 'monospace' },
  multiline: { minHeight: 90, textAlignVertical: 'top' },
  label: { fontSize: 11, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5, color: colors.ink500, marginBottom: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  choice: { borderWidth: 1, borderColor: colors.base600, borderRadius: 4, paddingHorizontal: 12, paddingVertical: 8 },
  choiceOn: { backgroundColor: colors.signal, borderColor: colors.signal },
  choiceText: { color: colors.ink300, fontSize: 13 },
  choiceTextOn: { color: colors.base950, fontWeight: '700' },
  thumb: { width: 76, height: 76, borderRadius: 4, backgroundColor: colors.base800 },
  remove: { color: colors.danger, fontSize: 11, textAlign: 'center', marginTop: 2 },
  row: { flexDirection: 'row', gap: 10 },
  flex: { flex: 1 },
  save: { marginTop: 24 },
  hint: { color: colors.ink500, fontSize: 11, textAlign: 'center', marginTop: 10 },
});
