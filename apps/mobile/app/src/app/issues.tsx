import { useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Alert, Button, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { confirmOwner } from '../lib/biometric';
import { appDeps } from '../lib/deps';
import {
  START_ISSUE_PATH,
  issueRows,
  issuesPath,
  startConfirmText,
  startFields,
  startOutcome,
  type DevOpenIssueList,
  type IssueRow,
} from '../lib/dev-start';
import { HubClient } from '../lib/hub-client';
import { loadIdentity } from '../lib/identity-store';

type State =
  | { readonly kind: 'loading' }
  | {
      readonly kind: 'ready';
      readonly client: HubClient;
      readonly project: string;
      readonly target: boolean;
      readonly rows: readonly IssueRow[];
    }
  | { readonly kind: 'error'; readonly message: string };

/** 대상 프로젝트의 열린 이슈(최근 갱신 50건). 시작은 확인 창과 본인 확인 뒤에 보낸다 */
export default function Issues() {
  const { project = '' } = useLocalSearchParams<{ project?: string }>();
  const navigation = useNavigation();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [starting, setStarting] = useState<number | null>(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: project.split('/').pop() || '이슈' });
  }, [navigation, project]);

  const load = useCallback(async () => {
    try {
      const identity = await loadIdentity();
      if (identity === null) {
        setState({ kind: 'error', message: '이 기기를 먼저 등록하세요.' });
        return;
      }
      if (project === '') {
        setState({ kind: 'error', message: '프로젝트를 고르지 않았습니다.' });
        return;
      }
      const client = new HubClient(identity, appDeps);
      const list = await client.call<DevOpenIssueList>('dev', 'GET', issuesPath(project));
      if (!list.ok) {
        setState({ kind: 'error', message: list.result });
        return;
      }
      setState({ kind: 'ready', client, project: list.project, target: list.target, rows: issueRows(list) });
    } catch (e) {
      setState({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, [project]);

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

  const start = async (client: HubClient, proj: string, row: IssueRow) => {
    const gate = await confirmOwner(`${proj}#${row.iid} ${row.action ?? '시작'}`);
    if (!gate.ok) {
      if (gate.message !== null) {
        Alert.alert('본인 확인', gate.message);
      }
      return;
    }
    setStarting(row.iid);
    try {
      const outcome = startOutcome(await client.form<unknown>('dev', START_ISSUE_PATH, startFields(proj, row.iid)));
      Alert.alert(outcome.ok ? '시작했습니다' : '받지 않았습니다', outcome.message);
    } catch (e) {
      Alert.alert('보내지 못했습니다', e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(null);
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
        <Text style={styles.title}>이슈를 읽지 못했습니다</Text>
        <Text style={styles.muted}>{state.message}</Text>
        <Button title="다시 시도" onPress={() => void refresh()} />
      </View>
    );
  }
  const { client } = state;
  return (
    <FlatList
      data={state.rows}
      keyExtractor={(r) => String(r.iid)}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
      ListEmptyComponent={
        <View style={styles.center}>
          <Text style={styles.muted}>열린 이슈가 없습니다.</Text>
        </View>
      }
      renderItem={({ item }) => (
        <View style={styles.card}>
          <Text style={styles.name}>
            #{item.iid} {item.title}
          </Text>
          <Text style={styles.muted}>{item.meta}</Text>
          {item.blocked === null ? null : <Text style={styles.blocked}>처리 안 함: {item.blocked}</Text>}
          {item.action === null ? null : (
            <View style={styles.actions}>
              <Button
                title={item.action}
                disabled={item.disabled || starting !== null}
                onPress={() =>
                  Alert.alert('이슈 시작', startConfirmText(state.project, state.target, item), [
                    { text: '취소', style: 'cancel' },
                    { text: item.action ?? '시작', onPress: () => void start(client, state.project, item) },
                  ])
                }
              />
              {item.disabled ? <Text style={styles.muted}>보관된 저장소는 시작할 수 없습니다.</Text> : null}
              {starting === item.iid ? <ActivityIndicator /> : null}
            </View>
          )}
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  title: { fontSize: 18, fontWeight: '600', textAlign: 'center' },
  muted: { color: '#59636e' },
  blocked: { color: '#cf222e' },
  card: { padding: 16, gap: 6, borderBottomWidth: 1, borderColor: '#d1d9e0' },
  name: { fontSize: 16, fontWeight: '600' },
  actions: { flexDirection: 'row', gap: 12, alignItems: 'center' },
});
