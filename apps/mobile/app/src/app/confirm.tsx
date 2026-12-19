import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Button, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { confirmOwner } from '../lib/biometric';
import { appDeps } from '../lib/deps';
import {
  ACTION_LABELS,
  OVERVIEW_PATH,
  actionOutcome,
  actionPrompt,
  actionRequest,
  confirmItems,
  type ConfirmAction,
  type ConfirmItem,
  type DevOverview,
} from '../lib/dev-confirm';
import { HubClient } from '../lib/hub-client';
import { loadIdentity } from '../lib/identity-store';

type State =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly client: HubClient; readonly enabled: boolean; readonly items: readonly ConfirmItem[] }
  | { readonly kind: 'error'; readonly message: string };

/** dev 이슈 에이전트의 확인 대기. 답(진행, 병합, 중단)은 본인 확인을 지난 뒤에만 보낸다. */
export default function Confirm() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [sending, setSending] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const identity = await loadIdentity();
      if (identity === null) {
        setState({ kind: 'error', message: '이 기기를 먼저 등록하세요.' });
        return;
      }
      const client = new HubClient(identity, appDeps);
      const ov = await client.call<DevOverview>('dev', 'GET', OVERVIEW_PATH);
      setState({ kind: 'ready', client, enabled: ov.enabled, items: confirmItems(ov) });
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

  const answer = async (client: HubClient, item: ConfirmItem, action: ConfirmAction) => {
    const gate = await confirmOwner(actionPrompt(item, action));
    if (!gate.ok) {
      if (gate.message !== null) {
        Alert.alert('본인 확인', gate.message);
      }
      return;
    }
    setSending(item.id);
    try {
      const req = actionRequest(item, action);
      const outcome = actionOutcome(action, await client.form<unknown>('dev', req.path, req.fields));
      Alert.alert(outcome.ok ? `${ACTION_LABELS[action]} 보냄` : '받지 않았습니다', outcome.message);
    } catch (e) {
      Alert.alert('보내지 못했습니다', e instanceof Error ? e.message : String(e));
    } finally {
      setSending(null);
      void load();
    }
  };

  const ask = (client: HubClient, item: ConfirmItem, action: ConfirmAction) => {
    if (action !== 'abort') {
      void answer(client, item, action);
      return;
    }
    Alert.alert(`${item.ref} 를 중단할까요?`, '작업트리의 변경은 버려집니다. PR 을 올린 뒤라면 PR 과 브랜치는 남습니다.', [
      { text: '취소', style: 'cancel' },
      { text: '중단', style: 'destructive', onPress: () => void answer(client, item, action) },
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
        <Text style={styles.title}>확인 대기를 읽지 못했습니다</Text>
        <Text style={styles.muted}>{state.message}</Text>
        <Button title="다시 시도" onPress={() => void refresh()} />
      </View>
    );
  }
  const { client } = state;
  return (
    <FlatList
      data={state.items}
      keyExtractor={(i) => String(i.id)}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
      ListEmptyComponent={
        <View style={styles.center}>
          <Text style={styles.muted}>{state.enabled ? '확인을 기다리는 일이 없습니다.' : 'PC 의 Dev Agent 에서 이슈 에이전트가 꺼져 있습니다.'}</Text>
        </View>
      }
      renderItem={({ item }) => (
        <View style={styles.card}>
          <Text style={styles.stage}>{item.stage}</Text>
          <Text style={styles.name}>
            {item.ref} {item.title}
          </Text>
          {item.summary === null ? null : <Text style={styles.summary}>{item.summary}</Text>}
          {item.busy ? <Text style={styles.muted}>작업 중이라 지금은 답을 받지 않습니다.</Text> : null}
          <View style={styles.actions}>
            {item.actions.map((a) => (
              <Button
                key={a}
                title={ACTION_LABELS[a]}
                color={a === 'abort' ? '#cf222e' : undefined}
                disabled={item.busy || sending !== null}
                onPress={() => ask(client, item, a)}
              />
            ))}
            {sending === item.id ? <ActivityIndicator /> : null}
          </View>
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  title: { fontSize: 18, fontWeight: '600', textAlign: 'center' },
  muted: { color: '#59636e', textAlign: 'center' },
  card: { padding: 16, gap: 8, borderBottomWidth: 1, borderColor: '#d1d9e0' },
  stage: { color: '#9a6700', fontWeight: '600' },
  name: { fontSize: 16, fontWeight: '600' },
  summary: { color: '#1f2328' },
  actions: { flexDirection: 'row', gap: 12, alignItems: 'center' },
});
