import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Button, StyleSheet, Text, TextInput, View } from 'react-native';
import { appDeps, deviceOs } from '../lib/deps';
import { HubClient, HubRequestError, pair, type Identity } from '../lib/hub-client';
import { clearIdentity, saveIdentity } from '../lib/identity-store';
import { parsePairingQr, type PairingTarget } from '../lib/qr';
import { newDeviceKey, verifyCodeOf } from '../lib/signing';

/** 승인을 기다리며 묻는 간격 */
const POLL_MS = 2000;

type Step =
  | { readonly kind: 'scan'; readonly error: string | null }
  | { readonly kind: 'name'; readonly target: PairingTarget }
  | { readonly kind: 'sending' }
  | { readonly kind: 'waiting'; readonly identity: Identity; readonly verifyCode: string };

/**
 * 등록: PC 관리 화면의 QR 을 읽고, 이 기기의 열쇠를 만들어 공개 키만 보내고, 확인 숫자를 보여 주며 승인을 기다린다.
 */
export default function Pair() {
  const [permission, requestPermission] = useCameraPermissions();
  const [step, setStep] = useState<Step>({ kind: 'scan', error: null });
  const [name, setName] = useState('내 폰');
  const scanned = useRef(false);

  const onScanned = (result: BarcodeScanningResult) => {
    if (scanned.current) {
      return;
    }
    const parsed = parsePairingQr(result.data);
    if (!parsed.ok) {
      setStep({ kind: 'scan', error: parsed.reason });
      return;
    }
    scanned.current = true;
    setStep({ kind: 'name', target: parsed.target });
  };

  const submit = async (target: PairingTarget) => {
    setStep({ kind: 'sending' });
    try {
      const key = newDeviceKey(appDeps.random);
      const res = await pair(appDeps, target.hub, { code: target.code, name: name.trim(), os: deviceOs(), publicKey: key.publicKey });
      const identity: Identity = { hub: target.hub, deviceId: res.deviceId, key };
      await saveIdentity(identity);
      // 허브가 준 값이 아니라 이 기기가 계산한 값을 보여 준다(PC 화면과 비교할 값)
      setStep({ kind: 'waiting', identity, verifyCode: verifyCodeOf(target.code, key.publicKey) });
    } catch (e) {
      scanned.current = false;
      setStep({ kind: 'scan', error: e instanceof Error ? e.message : String(e) });
    }
  };

  useEffect(() => {
    if (step.kind !== 'waiting') {
      return;
    }
    const client = new HubClient(step.identity, appDeps);
    let stopped = false;
    const tick = async () => {
      try {
        const { status } = await client.status();
        if (status === 'active' && !stopped) {
          router.replace('/');
          return;
        }
      } catch (e) {
        // 거부되었거나 대기 시간이 지나면 401 이 온다. 저장한 등록을 지우고 QR 읽기로 돌아간다
        if (e instanceof HubRequestError && e.status === 401 && !stopped) {
          stopped = true;
          await clearIdentity().catch(() => undefined);
          scanned.current = false;
          setStep({ kind: 'scan', error: 'PC 에서 거부했거나 승인 시간(10분)이 지났습니다. 새 QR 로 다시 등록하세요.' });
          return;
        }
        // 그 밖(네트워크 끊김 등)은 다시 묻는다
      }
      if (!stopped) {
        timer = setTimeout(() => void tick(), POLL_MS);
      }
    };
    let timer = setTimeout(() => void tick(), POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [step]);

  if (step.kind === 'waiting') {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>PC 화면의 확인 숫자와 같은지 보세요</Text>
        <Text style={styles.code}>{step.verifyCode}</Text>
        <Text style={styles.muted}>같으면 PC 에서 「승인」을 누르세요. 다르면 「거부」하세요.</Text>
        <ActivityIndicator />
      </View>
    );
  }
  if (step.kind === 'sending') {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }
  if (step.kind === 'name') {
    const target = step.target;
    return (
      <View style={styles.center}>
        <Text style={styles.title}>이 기기의 이름</Text>
        <TextInput style={styles.input} value={name} onChangeText={setName} maxLength={40} autoFocus />
        <Text style={styles.muted}>{target.hub}</Text>
        <Button title="등록" disabled={name.trim() === ''} onPress={() => void submit(target)} />
      </View>
    );
  }
  if (permission === null) {
    return <View style={styles.center} />;
  }
  if (!permission.granted) {
    return (
      <View style={styles.center}>
        <Text style={styles.title}>QR 을 읽으려면 카메라가 필요합니다</Text>
        <Button title="카메라 허용" onPress={() => void requestPermission()} />
      </View>
    );
  }
  return (
    <View style={styles.fill}>
      <CameraView style={styles.fill} barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={onScanned} />
      <View style={styles.overlay}>
        <Text style={styles.overlayText}>PC 의 허브 관리 화면에서 「기기 추가」를 눌러 뜬 QR 을 비추세요.</Text>
        {step.error === null ? null : <Text style={styles.error}>{step.error}</Text>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  title: { fontSize: 18, fontWeight: '600', textAlign: 'center' },
  muted: { color: '#59636e', textAlign: 'center' },
  code: { fontSize: 40, letterSpacing: 6, fontVariant: ['tabular-nums'] },
  input: { alignSelf: 'stretch', borderWidth: 1, borderColor: '#d1d9e0', borderRadius: 6, padding: 12, fontSize: 16 },
  overlay: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: 20, backgroundColor: 'rgba(0,0,0,0.6)', gap: 8 },
  overlayText: { color: '#fff', textAlign: 'center' },
  error: { color: '#ffb3b3', textAlign: 'center' },
});
