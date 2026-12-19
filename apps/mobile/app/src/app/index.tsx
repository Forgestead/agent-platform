import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Button, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { appDeps } from '../lib/deps';
import { HubClient, HubRequestError, type DevicePlatform } from '../lib/hub-client';
import { clearIdentity, loadIdentity } from '../lib/identity-store';

type State =
  | { readonly kind: 'loading' }
  | { readonly kind: 'pending' }
  | { readonly kind: 'ready'; readonly platforms: readonly DevicePlatform[] }
  | { readonly kind: 'error'; readonly message: string; readonly revoked: boolean };

/** 첫 화면: 페어링하지 않았으면 등록 화면으로, 했으면 떠 있는 플랫폼 목록 */
export default function Home() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const identity = await loadIdentity();
      if (identity === null) {
        router.replace('/pair');
        return;
      }
      const client = new HubClient(identity, appDeps);
      const { status } = await client.status();
      if (status === 'pending') {
        setState({ kind: 'pending' });
        return;
      }
      setState({ kind: 'ready', platforms: await client.platforms() });
    } catch (e) {
      const revoked = e instanceof HubRequestError && e.status === 401;
      setState({
        kind: 'error',
        revoked,
        message: revoked ? 'PC 에서 이 기기를 해제했거나 허브 시각이 맞지 않습니다.' : e instanceof Error ? e.message : String(e),
      });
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

  const forget = () => {
    Alert.alert('이 기기의 등록을 지울까요?', 'PC 관리 화면에서도 기기를 해제하세요.', [
      { text: '취소', style: 'cancel' },
      {
        text: '지우기',
        style: 'destructive',
        onPress: () => {
          void clearIdentity().then(() => router.replace('/pair'));
        },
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
  if (state.kind === 'pending') {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>PC 에서 승인을 기다립니다</Text>
        <Button title="다시 확인" onPress={() => void refresh()} />
      </View>
    );
  }
  if (state.kind === 'error') {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>허브에 붙지 못했습니다</Text>
        <Text style={styles.muted}>{state.message}</Text>
        <Button title="다시 시도" onPress={() => void refresh()} />
        {state.revoked ? <Button title="다시 등록" onPress={forget} /> : null}
      </View>
    );
  }
  return (
    <FlatList
      data={state.platforms}
      keyExtractor={(p) => p.id}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
      renderItem={({ item }) => (
        <View style={styles.row}>
          <Text style={styles.name}>{item.label}</Text>
          <Text style={item.running ? styles.on : styles.muted}>
            {item.running ? `켜짐${item.version === null ? '' : ` v${item.version}`}` : '꺼짐'}
          </Text>
        </View>
      )}
      ListFooterComponent={
        <View style={styles.footer}>
          <Button title="이 기기 등록 지우기" onPress={forget} />
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  title: { fontSize: 18, fontWeight: '600', textAlign: 'center' },
  muted: { color: '#59636e', textAlign: 'center' },
  on: { color: '#1a7f37' },
  row: { flexDirection: 'row', justifyContent: 'space-between', padding: 16, borderBottomWidth: 1, borderColor: '#d1d9e0' },
  name: { fontSize: 16 },
  footer: { padding: 24 },
});
