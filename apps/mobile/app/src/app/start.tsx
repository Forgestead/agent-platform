import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Button, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { confirmOwner } from '../lib/biometric';
import { appDeps } from '../lib/deps';
import {
  PROJECTS_PATH,
  ROUTINES_PATH,
  RUN_ROUTINE_PATH,
  projectRows,
  routineRows,
  startOutcome,
  type DevProjectList,
  type DevRoutineList,
  type ProjectRow,
  type RoutineRow,
} from '../lib/dev-start';
import { HubClient } from '../lib/hub-client';
import { loadIdentity } from '../lib/identity-store';

type State =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'ready';
      readonly client: HubClient;
      readonly issuesEnabled: boolean;
      readonly projects: readonly ProjectRow[];
      readonly routines: readonly RoutineRow[];
    }
  | { readonly kind: 'error'; readonly message: string };

/** dev 작업 시작: 루틴 즉시 실행과, 이슈 에이전트 대상 프로젝트(누르면 열린 이슈 목록) */
export default function Start() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [running, setRunning] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const identity = await loadIdentity();
      if (identity === null) {
        setState({ kind: 'error', message: '이 기기를 먼저 등록하세요.' });
        return;
      }
      const client = new HubClient(identity, appDeps);
      const [projects, routines] = await Promise.all([
        client.call<DevProjectList>('dev', 'GET', PROJECTS_PATH),
        client.call<DevRoutineList>('dev', 'GET', ROUTINES_PATH),
      ]);
      setState({
        kind: 'ready',
        client,
        issuesEnabled: projects.enabled,
        projects: projectRows(projects),
        routines: routineRows(routines),
      });
    } catch (e) {
      setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, []);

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

  const runNow = async (client: HubClient, r: RoutineRow) => {
    const gate = await confirmOwner(`루틴 '${r.name}' 지금 실행`);
    if (!gate.ok) {
      if (gate.message !== null) {
        Alert.alert('본인 확인', gate.message);
      }
      return;
    }
    setRunning(r.id);
    try {
      const outcome = startOutcome(await client.form<unknown>('dev', RUN_ROUTINE_PATH, { id: r.id }));
      Alert.alert(outcome.ok ? '접수했습니다' : '받지 않았습니다', outcome.message);
    } catch (e) {
      Alert.alert('보내지 못했습니다', e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(null);
      void load();
    }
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
        <Text style={styles.title}>Dev Agent 를 읽지 못했습니다</Text>
        <Text style={styles.muted}>{state.message}</Text>
        <Button title="다시 시도" onPress={() => void refresh()} />
      </View>
    );
  }
  const { client } = state;
  return (
    <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}>
      <Text style={styles.section}>루틴</Text>
      {state.routines.length === 0 ? <Text style={[styles.muted, styles.empty]}>등록한 루틴이 없습니다. PC 의 질의 화면에서 만드세요.</Text> : null}
      {state.routines.map((r) => (
        <View key={r.id} style={styles.card}>
          <View style={styles.head}>
            <Text style={styles.name}>{r.name}</Text>
            <Text style={styles.muted}>{r.schedule}</Text>
          </View>
          <Text numberOfLines={3}>{r.question}</Text>
          <View style={styles.actions}>
            <Button title="지금 실행" disabled={running !== null} onPress={() => void runNow(client, r)} />
            {running === r.id ? <ActivityIndicator /> : null}
          </View>
        </View>
      ))}
      <Text style={styles.section}>이슈 시작</Text>
      {!state.issuesEnabled ? (
        <Text style={[styles.muted, styles.empty]}>PC 의 Dev Agent 에서 이슈 에이전트가 꺼져 있습니다.</Text>
      ) : state.projects.length === 0 ? (
        <Text style={[styles.muted, styles.empty]}>대상 프로젝트가 없습니다. PC 의 설정에서 저장소를 더하세요.</Text>
      ) : null}
      {state.issuesEnabled
        ? state.projects.map((p) => (
            <Pressable
              key={p.path}
              style={styles.card}
              accessibilityRole="button"
              onPress={() => router.push({ pathname: '/issues', params: { project: p.path } })}
            >
              <Text style={styles.name}>{p.path}</Text>
              <Text style={styles.muted}>{p.error ?? '열린 이슈 보기'}</Text>
            </Pressable>
          ))
        : null}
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
  name: { fontSize: 16, fontWeight: '600', flexShrink: 1 },
  actions: { flexDirection: 'row', gap: 12, alignItems: 'center' },
});
