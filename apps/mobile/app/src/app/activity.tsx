import { useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Alert, Button, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  abortOutcome,
  abortPath,
  approveOutcome,
  approvePath,
  loadActivity,
  type ActivityPlatform,
  type ActivityRow,
  type ActivityView,
  type ConfirmExperiment,
  type Tone,
} from '../lib/activity';
import { confirmOwner } from '../lib/biometric';
import { appDeps } from '../lib/deps';
import { HubClient } from '../lib/hub-client';
import { loadIdentity } from '../lib/identity-store';

type State =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly client: HubClient; readonly view: ActivityView }
  | { readonly kind: 'error'; readonly message: string };

const TITLES: Readonly<Record<ActivityPlatform, string>> = { research: 'Research 작업', video: 'Video 작업' };

/**
 * research, video 의 작업 현황. research 의 승인 대기 실험은 여기서 승인할 수 있고(본인 확인 뒤), 도는 작업은 멈출 수 있다.
 * video 의 판 승인은 판을 읽어야 하므로 PC 화면에서 한다.
 */
export default function Activity() {
  const params = useLocalSearchParams<{ platform?: string }>();
  const platform: ActivityPlatform = params.platform === 'video' ? 'video' : 'research';
  const navigation = useNavigation();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState<string | null>(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: TITLES[platform] });
  }, [navigation, platform]);

  const load = useCallback(async () => {
    try {
      const identity = await loadIdentity();
      if (identity === null) {
        setState({ kind: 'error', message: '이 기기를 먼저 등록하세요.' });
        return;
      }
      const client = new HubClient(identity, appDeps);
      const view = await loadActivity(platform, (path) => client.call<unknown>(platform, 'GET', path));
      setState({ kind: 'ready', client, view });
    } catch (e) {
      setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, [platform]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const refresh = async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };

  /** 본인 확인 뒤 보낸다. 결과는 알림 창으로 알리고 다시 읽는다 */
  const send = async (
    key: string,
    prompt: string,
    request: () => Promise<{ readonly ok: boolean; readonly message: string }>,
  ) => {
    const gate = await confirmOwner(prompt);
    if (!gate.ok) {
      if (gate.message !== null) {
        Alert.alert('본인 확인', gate.message);
      }
      return;
    }
    setSending(key);
    try {
      const outcome = await request();
      Alert.alert(outcome.ok ? '보냈습니다' : '받지 않았습니다', outcome.message);
    } catch (e) {
      Alert.alert('보내지 못했습니다', e instanceof Error ? e.message : String(e));
    } finally {
      setSending(null);
      void load();
    }
  };

  const approve = (client: HubClient, exp: ConfirmExperiment) => {
    Alert.alert(`${exp.title} 를 승인할까요?`, '승인하면 PC 의 샌드박스에서 실험을 바로 실행합니다.', [
      { text: '취소', style: 'cancel' },
      {
        text: '승인',
        onPress: () =>
          void send(`e${exp.id}`, `${exp.title}: 승인`, async () =>
            approveOutcome(await client.call<unknown>('research', 'POST', approvePath(exp.id))),
          ),
      },
    ]);
  };

  const abort = (client: HubClient, row: ActivityRow) => {
    Alert.alert(`작업 #${row.id} 를 멈출까요?`, row.title, [
      { text: '취소', style: 'cancel' },
      {
        text: '멈추기',
        style: 'destructive',
        onPress: () =>
          void send(`j${row.id}`, `작업 #${row.id}: 멈추기`, async () =>
            abortOutcome(await client.call<unknown>(platform, 'POST', abortPath(row.id))),
          ),
      },
    ]);
  };

  if (state.kind === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }
  if (state.kind === 'error') {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>작업을 읽지 못했습니다</Text>
        <Text style={styles.muted}>{state.message}</Text>
        <Button title="다시 시도" onPress={() => void refresh()} />
      </View>
    );
  }
  const { client, view } = state;
  return (
    <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}>
      {view.experiments.length > 0 ? <Text style={styles.section}>승인 대기 실험</Text> : null}
      {view.experiments.map((exp) => (
        <View key={`e${exp.id}`} style={styles.card}>
          <Text style={styles.confirm}>{exp.project}</Text>
          <Text style={styles.name}>{exp.title}</Text>
          {exp.hypothesis === '' ? null : <Text>{exp.hypothesis}</Text>}
          <View style={styles.actions}>
            <Button title="승인" disabled={sending !== null} onPress={() => approve(client, exp)} />
            {sending === `e${exp.id}` ? <ActivityIndicator /> : null}
          </View>
        </View>
      ))}
      <Text style={styles.section}>최근 작업</Text>
      {view.rows.length === 0 ? <Text style={[styles.muted, styles.empty]}>작업이 없습니다.</Text> : null}
      {view.rows.map((row) => (
        <View key={`j${row.id}`} style={styles.card}>
          <View style={styles.head}>
            <Text style={styles.meta}>{row.meta}</Text>
            <Text style={TONE_STYLES[row.tone]}>{row.statusLabel}</Text>
          </View>
          <Text style={styles.name}>{row.title}</Text>
          {row.hint === null ? null : <Text style={styles.muted}>{row.hint}</Text>}
          {row.abortable ? (
            <View style={styles.actions}>
              <Button title="멈추기" color="#cf222e" disabled={sending !== null} onPress={() => abort(client, row)} />
              {sending === `j${row.id}` ? <ActivityIndicator /> : null}
            </View>
          ) : null}
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  title: { fontSize: 18, fontWeight: '600', textAlign: 'center' },
  muted: { color: '#59636e' },
  empty: { padding: 16 },
  section: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 4, fontWeight: '600', color: '#59636e' },
  card: { padding: 16, gap: 6, borderBottomWidth: 1, borderColor: '#d1d9e0' },
  head: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  meta: { color: '#59636e', flexShrink: 1 },
  name: { fontSize: 16, fontWeight: '600' },
  confirm: { color: '#9a6700', fontWeight: '600' },
  actions: { flexDirection: 'row', gap: 12, alignItems: 'center' },
});

const TONE_STYLES = StyleSheet.create<Record<Tone, { color: string; fontWeight?: '600' }>>({
  run: { color: '#0969da', fontWeight: '600' },
  confirm: { color: '#9a6700', fontWeight: '600' },
  done: { color: '#1a7f37' },
  fail: { color: '#cf222e', fontWeight: '600' },
  muted: { color: '#59636e' },
});
