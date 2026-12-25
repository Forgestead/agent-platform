import { inShell } from '@forgestead/contract/base.ts';
import {
  RECEIVE_PATH,
  type Received,
  type Receiver,
  RECEIVERS_PATH,
  type ReceiversView,
  type Transfer,
  type TransferKind,
} from '@forgestead/contract/transfer.ts';
import { useEffect, useState } from 'react';

/** 보낼 그림. `url` 은 브라우저가 부를 주소다(`appUrl` 을 거친 것). */
export interface Figure {
  readonly name: string;
  readonly url: string;
}

export interface Draft {
  readonly title: string;
  /** 마크다운 */
  readonly body: string;
  readonly from: string;
  readonly figures?: readonly Figure[];
}

/** 화면 하나에 단추가 여럿이어도 한 번만 묻는다. */
const FRESH_MS = 30_000;
const asked = new Map<TransferKind, { readonly at: number; readonly answer: Promise<readonly Receiver[]> }>();

async function ask(kind: TransferKind): Promise<readonly Receiver[]> {
  try {
    const res = await fetch(`${RECEIVERS_PATH}?kind=${kind}`);
    return res.ok ? ((await res.json()) as ReceiversView).receivers : [];
  } catch {
    return [];
  }
}

function receiversOf(kind: TransferKind): Promise<readonly Receiver[]> {
  const kept = asked.get(kind);
  if (kept !== undefined && Date.now() - kept.at < FRESH_MS) {
    return kept.answer;
  }
  const answer = ask(kind);
  asked.set(kind, { at: Date.now(), answer });
  return answer;
}

/** 그 종류를 받는 플랫폼. 플랫폼을 혼자 띄웠거나 받을 곳이 없으면 빈 목록이다. */
export function useReceivers(kind: TransferKind): readonly Receiver[] {
  const [list, setList] = useState<readonly Receiver[]>([]);
  useEffect(() => {
    if (!inShell) {
      return;
    }
    let live = true;
    void receiversOf(kind).then((r) => {
      if (live) {
        setList(r);
      }
    });
    return () => {
      live = false;
    };
  }, [kind]);
  return list;
}

/** 보내고 받은 쪽의 답을 준다. 받은 것을 볼 주소는 브라우저가 부를 꼴로 바꾼다. */
export async function send(to: Receiver, data: Transfer, figures: readonly Figure[]): Promise<Received> {
  const form = new FormData();
  form.set('data', JSON.stringify(data));
  for (const f of figures) {
    const res = await fetch(f.url);
    if (!res.ok) {
      return { ok: false, result: `그림을 불러오지 못했습니다: ${f.name}` };
    }
    form.append('file', await res.blob(), f.name);
  }
  const res = await fetch(`/${to.id}${RECEIVE_PATH}`, { method: 'POST', body: form });
  const answer = (await res.json().catch(() => null)) as Received | null;
  if (typeof answer?.result !== 'string') {
    return { ok: false, result: `${to.label} 플랫폼에 보내지 못했습니다(${res.status}).` };
  }
  return answer.ok ? { ...answer, href: `/${to.id}${answer.href}` } : answer;
}
