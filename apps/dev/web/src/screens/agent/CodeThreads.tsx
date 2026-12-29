import type { WorkspaceThreadRow } from '@api/lists.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useEffect, useRef, useState } from 'react';

import { api } from '../../lib/api.ts';
import { useEvery } from '../../lib/awake.tsx';
import { useOnShow } from '../../lib/changes.ts';
import { ago } from '../../lib/format.ts';
import { cut, threadDot } from '../workspace/view.ts';

/** 이 이슈 세션에서 「코드에서 열기」로 시작한 대화. 코드 화면에서 돌아올 때와 15초마다 다시 읽는다. */
export function useCodeThreads(sessionId: number): readonly WorkspaceThreadRow[] {
  const [got, setGot] = useState<{ readonly id: number; readonly list: readonly WorkspaceThreadRow[] } | null>(null);
  const wanted = useRef(sessionId);
  wanted.current = sessionId;
  const load = async () => {
    try {
      const list = await api.workspace.ofIssue(sessionId);
      if (wanted.current === sessionId) {
        setGot({ id: sessionId, list });
      }
    } catch {
      // 다음 주기에 다시 읽는다
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 세션이 바뀔 때만
  }, [sessionId]);
  useOnShow(() => void load());
  useEvery(() => void load(), 15_000);
  return got?.id === sessionId ? got.list : [];
}

/** 「코드 대화」 기록: 누르면 코드 화면의 그 대화로 간다. */
export function CodeThreads({ list }: { readonly list: readonly WorkspaceThreadRow[] }) {
  return (
    <ul className="codeths" id="codeThreads">
      {list.map((t) => (
        <li key={t.id}>
          <a href={appUrl(`/workspace#w=${t.workspaceId}&t=${t.id}`)}>
            <span className={`ts ${threadDot(t.state)}`} />
            <span className="tt">{cut(t.title, 160)}</span>
            <span className="tw">
              {t.workspace ?? ''} · {ago(t.updatedAt)}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
