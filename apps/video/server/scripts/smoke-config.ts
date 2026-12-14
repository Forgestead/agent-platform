import type { AppConfig } from '../src/config/config.ts';

/**
 * 스모크(`bun run video:smoke`)의 설정. 모델은 스모크가 정한다. 확인용 인스턴스라 다른 플랫폼을 찾지 않는다:
 * `--serve` 로 띄워도 사용자의 알림 폴더(`~/.forgestead/run`)를 읽지 않고 자기 소개(`GET /api/platforms/self`)도 달지 않는다.
 * 스모크는 실제 Claude 를 불러 시험에서 띄우지 못하므로, 이 함수와 스모크가 이것을 쓰는지를 `test/peers.test.ts` 가 본다.
 */
export function smokeConfig(base: AppConfig, model: string): AppConfig {
  return { ...base, model, peers: { ...base.peers, enabled: false } };
}
