import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { clip } from '@forgestead/contract/build.ts';
import { STATUS_PATH } from '@forgestead/contract/manifest.ts';
import { parseStatus } from '@forgestead/contract/parse.ts';
import { type Notice, NOTICE_MAX, type PushKind, type Status } from '@forgestead/contract/status.ts';

import { type ReadJson, readJson, valid } from '../../platforms/manifests.ts';
import type { Peers } from '../peers.ts';
import type { WaitingItem, WaitingSource } from './watcher.ts';

/**
 * 플랫폼 하나의 알릴 거리. 약속한 상태(`STATUS_PATH`)만 읽는다. 무엇을 어떤 글로 알릴지는 플랫폼이 정하고,
 * 틀은 이슈나 논문이나 대본이 무엇인지 모른다.
 */
export class StatusSource implements WaitingSource {
  readonly platform: PlatformId;
  readonly #peers: Peers;
  readonly #read: ReadJson;
  /** 알림 목록이 꽉 찼을 때 가장 오래된 것의 시각. 앞의 것이 지워져 목록 끝에 다시 올라온 더 오래된 알림은 새것이 아니다. */
  #floor = 0;

  constructor(peers: Peers, platform: PlatformId, read: ReadJson = readJson) {
    this.#peers = peers;
    this.platform = platform;
    this.#read = read;
  }

  async waiting(): Promise<readonly WaitingItem[] | null> {
    const peer = await this.#peers.find(this.platform);
    if (!peer.running || peer.port === null) {
      return null;
    }
    const { turns, notices } = valid(parseStatus(await this.#read(peer.port, STATUS_PATH)));
    const items = statusItems({ turns, notices: notices.filter((n) => Date.parse(n.at) >= this.#floor) });
    if (notices.length >= NOTICE_MAX) {
      this.#floor = Math.max(this.#floor, Math.min(...notices.map((n) => Date.parse(n.at))));
    }
    return items;
  }
}

/** 알림 한 줄에 적는 제목의 길이(자) */
const PUSH_TITLE_MAX = 70;

/** 긴 제목을 줄인다. 끝에 붙은 결과(`… 완료`)는 남긴다. */
function short(title: string): string {
  const end = / (?:완료|실패|병합됨|사람 판단 필요)$/.exec(title)?.[0] ?? '';
  return clip(title.slice(0, title.length - end.length), PUSH_TITLE_MAX - end.length) + end;
}

/** 사람이 할 일은 모두, 알림은 플랫폼이 폰으로 보내라고 한 것만. */
export function statusItems({ turns, notices }: Pick<Status, 'turns' | 'notices'>): WaitingItem[] {
  return [
    ...turns.map((t): WaitingItem => ({
      id: `turn:${t.id}`,
      kind: 'confirm',
      text: `확인 필요: ${short(t.title)} (${t.ask})`,
      href: t.href,
    })),
    ...notices.flatMap((n): WaitingItem[] =>
      n.push === null ? [] : [{ id: `notice:${n.id}`, kind: kindOf(n), text: short(n.title), href: n.href }],
    ),
  ];
}

/** 종류를 주지 않는 앞 판의 플랫폼은 정도로 가른다. */
const kindOf = (n: Notice): PushKind => n.pushKind ?? (n.level === 'ok' || n.level === 'error' ? 'done' : 'note');
