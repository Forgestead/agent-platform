import type { DevicePlatform } from './api/hub.ts';
import type { PeerFinder } from './peers.ts';
import type { SettingsStore } from './settings.ts';

/**
 * 폰에 보일 플랫폼: 이 PC 에서 한 번이라도 떠 있는 것을 본 것만. 제품은 꺼질 때 알림 파일을 지우므로, 본 것을 허브 설정에
 * 기억해 두어야 「꺼짐」과 「이 PC 에 없음」을 가를 수 있다.
 */
export async function knownPlatforms(peers: PeerFinder, settings: SettingsStore): Promise<DevicePlatform[]> {
  const found = await peers.all();
  for (const p of found) {
    if (p.running) {
      settings.remember(p.id);
    }
  }
  const known = settings.get().platforms;
  return found
    .filter((p) => known.includes(p.id))
    .map((p) => ({ id: p.id, name: p.name, label: p.label, running: p.running, version: p.version }));
}
