import { appUrl } from '@forgestead/contract/base.ts';
import { STATUS_PATH } from '@forgestead/contract/manifest.ts';
import type { Notice, Status, Usage } from '@forgestead/contract/status.ts';
import { useEffect, useRef, useState } from 'react';

import type { NoticeView } from './notices.ts';

export interface BatteryView {
  /** battery 다음에 붙는 색 클래스(ok, warn, err, none) */
  readonly cls: string;
  /** 남은 비율(%). 게이지 폭 */
  readonly width: number;
  readonly label: string;
  readonly title: string;
}

/** 남은 비율의 색: 15% 아래는 err, 40% 아래는 warn. */
export function levelOf(remaining: number): 'ok' | 'warn' | 'err' {
  return remaining <= 15 ? 'err' : remaining <= 40 ? 'warn' : 'ok';
}

const WINDOW_NAMES = { '5h': '5시간', '7d': '7일' } as const;

/** Claude 사용량 배터리: 5시간 한도의 남은 비율. 아직 모르면 빈 배터리. */
export function usageBattery(usage: Usage | undefined): BatteryView {
  const five = usage?.windows.find((w) => w.id === '5h');
  if (usage === undefined || five === undefined) {
    return { cls: 'none', width: 0, label: '–', title: 'Claude 사용량을 아직 확인하지 못했습니다.' };
  }
  const left = Math.round(100 - five.percent);
  const lines = usage.windows.map((w) => {
    const reset = w.resetsAt === null ? '' : ` · ${clock(w.resetsAt)} 초기화`;
    return `${WINDOW_NAMES[w.id]} 한도 ${Math.round(w.percent)}% 사용${reset}`;
  });
  return { cls: levelOf(left), width: left, label: `${left}%`, title: ['Claude 사용량', ...lines].join('\n') };
}

function clock(iso: string): string {
  return new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}

/** 약속의 알림을 알림함의 줄로. */
export function noticeView(n: Notice): NoticeView {
  return { t: Date.parse(n.at), m: n.title, b: null, k: n.level === 'error' ? 'err' : n.level, link: n.href, src: '' };
}

const POLL_MS = 60_000;
/** 사용량은 서버가 뒤에서 읽는다. 첫 답에 없으면 조금 뒤 다시 본다 */
const SOON_MS = 4000;
const SOON_TRIES = 4;
/** 작업이 잇달아 끝날 때 한 번만 묻는다 */
const SETTLE_MS = 400;

/**
 * 이 플랫폼의 상태(`/api/shell/status`)를 1분마다, 그리고 `signal` 이 바뀔 때 읽는다. 탭이 가려져 있으면 쉬고 다시 보이면 읽는다.
 * 읽지 못하면 앞 값을 그대로 둔다. `onStatus` 는 받을 때마다 부른다.
 */
export function useShellStatus(signal: unknown, onStatus: (status: Status) => void): Status | null {
  const [status, setStatus] = useState<Status | null>(null);
  const read = useRef(onStatus);
  read.current = onStatus;
  const tries = useRef(0);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let stopped = false;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const load = async (): Promise<void> => {
      if (document.hidden) {
        return;
      }
      try {
        const res = await fetch(appUrl(STATUS_PATH));
        const next = (res.ok ? await res.json() : null) as Status | null;
        if (stopped || !Array.isArray(next?.notices)) {
          return;
        }
        setStatus(next);
        read.current(next);
        if (next.usage === undefined && tries.current < SOON_TRIES) {
          tries.current++;
          soon = setTimeout(() => setAgain((n) => n + 1), SOON_MS);
        }
      } catch {
        // 다음 차례에 다시
      }
    };
    const settle = setTimeout(() => void load(), SETTLE_MS);
    const timer = setInterval(() => void load(), POLL_MS);
    const onVisible = () => void load();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearTimeout(settle);
      clearTimeout(soon);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [signal, again]);
  return status;
}
