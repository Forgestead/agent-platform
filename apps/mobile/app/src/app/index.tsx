import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Button, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { appDeps } from '../lib/deps';
import { HubClient, HubRequestError, type DevicePlatform } from '../lib/hub-client';
import { clearIdentity, loadIdentity } from '../lib/identity-store';
import { disablePush, enablePush } from '../lib/push';

type State =
  | { readonly kind: 'loading' }
  | { readonly kind: 'pending' }
  | {
      readonly kind: 'ready';
      readonly client: HubClient;
      readonly push: boolean;
      readonly platforms: readonly DevicePlatform[];
    }
  | { readonly kind: 'error'; readonly message: string; readonly revoked: boolean };

type PlatformLink = { readonly label: string; readonly href: '/confirm' | '/start' | '/activity?platform=research' | '/activity?platform=video' };

/** 떠 있는 플랫폼마다 여는 화면 */
function platformLinks(id: DevicePlatform['id']): readonly PlatformLink[] {
  if (id === 'dev') {
    return [
      { label: '확인 대기', href: '/confirm' },
      { label: '작업 시작', href: '/start' },
    ];
  }
  return [{ label: '작업 보기', href: `/activity?platform=${id}` }];
}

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
      const { status, push } = await client.status();
      if (status === 'pending') {
        setState({ kind: 'pending' });
        return;
      }
      setState({ kind: 'ready', client, push, platforms: await client.platforms() });
      if (push) {
        // 토큰은 바뀔 수 있다. 이미 허락했으면 말없이 다시 맡긴다
        void enablePush(client, false).catch(() => undefined);
      }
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

  const togglePush = async (client: HubClient, on: boolean) => {
    try {
      if (on) {
        const res = await enablePush(client, true);
        if (!res.ok) {
          Alert.alert('알림을 켜지 못했습니다', res.message);
          return;
        }
      } else {
        await disablePush(client);
      }
      await load();
    } catch (e) {
      Alert.alert('알림 설정 실패', e instanceof Error ? e.message : String(e));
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
          <View style={styles.rowHead}>
            <Text style={styles.name}>{item.label}</Text>
            <Text style={item.running ? styles.on : styles.muted}>
              {item.running ? `켜짐${item.version === null ? '' : ` v${item.version}`}` : '꺼짐'}
            </Text>
          </View>
          {item.running ? (
            <View style={styles.links}>
              {platformLinks(item.id).map((l) => (
                <Pressable key={l.label} accessibilityRole="button" onPress={() => router.push(l.href)}>
                  <Text style={styles.link}>{l.label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      )}
      ListFooterComponent={
        <View style={styles.footer}>
          <Text style={styles.muted}>{state.push ? '확인, 작업 알림: 켜짐' : '확인, 작업 알림: 꺼짐'}</Text>
          <Button
            title={state.push ? '알림 끄기' : '알림 켜기'}
            onPress={() => void togglePush(state.client, !state.push)}
          />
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
  row: { padding: 16, gap: 10, borderBottomWidth: 1, borderColor: '#d1d9e0' },
  rowHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  links: { flexDirection: 'row', gap: 20 },
  link: { color: '#0969da', fontSize: 15 },
  name: { fontSize: 16 },
  footer: { padding: 24, gap: 12 },
});
