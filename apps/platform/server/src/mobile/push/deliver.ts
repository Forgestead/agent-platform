import { log } from '@forgestead/agent-core/log.ts';

import type { PushPayload } from '../../api/mobile.ts';
import type { DeviceStore } from '../devices/store.ts';
import { badInput, HubError, notFound } from '../errors.ts';
import type { PushMessage, PushResult, PushSender } from './web-push.ts';

/**
 * 알림을 보내고 기기마다 결과를 남긴다(「모바일 연동」 화면이 보인다). 더는 없는 구독은 지운다. 던지지 않는다.
 * 푸시 서비스가 받은 것까지만 안다. 폰에 떴는지는 알 길이 없다.
 */
export async function deliver(store: DeviceStore, sender: PushSender, messages: readonly PushMessage[], at: number): Promise<number> {
  let result: PushResult;
  try {
    result = await sender.send(messages);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    log.warn(`푸시 알림을 보내지 못했습니다: ${why}`);
    result = { sent: 0, gone: [], failed: new Map(messages.map((m) => [m.to.endpoint, why])) };
  }
  const gone = new Set(result.gone);
  const tried = new Set(messages.map((m) => m.to.endpoint));
  for (const d of store.list()) {
    // 보내는 동안 알림을 껐다 켠 기기는 구독 주소가 달라 건드리지 않는다
    if (d.push === null || !tried.has(d.push.endpoint)) {
      continue;
    }
    if (gone.has(d.push.endpoint)) {
      store.setPush(d.id, null);
      store.setLastPush(d.id, { at, error: '모바일에서 알림이 해제되었습니다. 모바일의 「설정」에서 알림을 다시 켜세요.' });
      log.info(`더는 없는 알림 구독이라 삭제했습니다: ${d.id}`);
    } else {
      store.setLastPush(d.id, { at, error: result.failed.get(d.push.endpoint) ?? null });
    }
  }
  return result.sent;
}

const TEST: PushPayload = {
  title: 'Forgestead',
  body: '테스트 알림입니다. 이 모바일에서 알림을 받을 수 있습니다.',
  url: '/#/settings',
  tag: 'test',
};

/** 사람이 누른 테스트 알림. 보내지 못하면 이유를 던진다. */
export async function sendTest(store: DeviceStore, sender: PushSender, id: string, at: number): Promise<void> {
  const d = store.get(id);
  if (d?.status !== 'active') {
    throw notFound('기기가 없습니다.');
  }
  if (d.push === null) {
    throw badInput('알림이 꺼져 있습니다. 모바일의 「설정」에서 「알림 켜기」를 누르세요.');
  }
  await deliver(store, sender, [{ to: d.push, payload: TEST }], at);
  const error = store.get(id)?.lastPush?.error ?? null;
  if (error !== null) {
    throw new HubError(502, `알림을 보내지 못했습니다. ${error}`);
  }
}
