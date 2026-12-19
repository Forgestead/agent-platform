import type { PlatformId } from '../../src/api/peers.ts';
import { readAnnouncement } from '../../src/platform/peer-file.ts';
import { isNonce, NONCE_PARAM, proofOf } from '../../src/platform/peer-proof.ts';
import type { PeerGet } from '../../src/platform/peers.ts';

/** 확인 호출의 경로에서 nonce 를 꺼낸다. 없거나 꼴이 틀리면 null. */
export function nonceOf(path: string): string | null {
  const value = new URL(path, 'http://127.0.0.1/').searchParams.get(NONCE_PARAM);
  return isNonce(value) ? value : null;
}

/**
 * 진짜 제품처럼 답하는 가짜 확인 호출. 적어 둔 포트만 그 id 로 답하고, nonce 가 오면 그 제품의 알림 파일(`runDir`)이
 * 이 프로세스의 것이고 그 포트를 가리킬 때 그 토큰으로 증명을 붙인다. 부른 포트를 적어 둔다.
 */
export function provingPeer(runDir: string, ports: Record<number, PlatformId>): { readonly get: PeerGet; readonly calls: number[] } {
  const calls: number[] = [];
  return {
    calls,
    get: async (port, path) => {
      calls.push(port);
      const id = ports[port];
      if (id === undefined) {
        throw new Error('연결 거부');
      }
      const nonce = nonceOf(path);
      const note = readAnnouncement(id, runDir);
      const proof =
        nonce !== null && note !== null && note.pid === process.pid && note.port === port && note.token !== null
          ? proofOf(note.token, id, port, nonce)
          : undefined;
      return { status: 200, body: JSON.stringify({ id, version: '1.0.0', proof }) };
    },
  };
}
