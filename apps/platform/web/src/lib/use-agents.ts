import type { AgentsView } from '@api/agents.ts';
import type { TeamBook } from '@forgestead/agent-core/api/teams.ts';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from './api.ts';

const NOTICE_MS = 6_000;

export interface AgentsNotice {
  readonly text: string;
  readonly action: { readonly label: string; readonly run: () => void } | null;
}

/** `said` 를 주면 결과를 알리고 되돌릴 수 있게 한다. 텍스트를 입력하는 동안의 저장에는 주지 않는다. */
export type Change = (next: (book: TeamBook) => TeamBook, said?: string) => void;

/**
 * 에이전트와 팀을 읽고, 바꾸면 바로 저장한다. 화면은 저장을 기다리지 않는다. 저장하는 동안 더 바뀌면 끝난 뒤 마지막 값만 한 번 더 저장한다.
 * 서버가 거절하면(다른 창에서 먼저 바꿈 등) 서버의 값으로 돌아가고, 연결이 끊겼으면 화면의 값을 두고 다시 저장하게 한다.
 */
export function useAgents() {
  const [book, setBook] = useState<TeamBook | null>(null);
  const [notice, setNotice] = useState<AgentsNotice | null>(null);
  const now = useRef<TeamBook | null>(null);
  const rev = useRef(0);
  const saving = useRef(false);
  const dirty = useRef(false);

  const show = useCallback((next: TeamBook) => {
    now.current = next;
    setBook(next);
  }, []);

  const load = useCallback(async () => {
    const view = await api.agents.view();
    // 읽는 사이에 저장했으면 늦게 온 옛 값으로 덮지 않는다.
    if (!saving.current && !dirty.current && view.rev >= rev.current) {
      if (view.rev !== rev.current) {
        setNotice(null);
      }
      rev.current = view.rev;
      show({ agents: view.agents, teams: view.teams });
    }
  }, [show]);

  const save = useCallback(async () => {
    if (saving.current) {
      return;
    }
    saving.current = true;
    try {
      while (dirty.current && now.current !== null) {
        dirty.current = false;
        const next: AgentsView = { rev: rev.current, agents: now.current.agents, teams: now.current.teams };
        rev.current = (await api.agents.save(next)).rev;
      }
      saving.current = false;
    } catch (e) {
      saving.current = false;
      dirty.current = false;
      const text = e instanceof Error ? e.message : String(e);
      const back = await load().then(
        () => true,
        () => false,
      );
      // 저장하지 못한 것이 남아 있는 동안에는 다시 읽어도 화면의 값을 지킨다.
      dirty.current = !back;
      const again = (): void => {
        setNotice(null);
        void save();
      };
      setNotice({ text, action: back ? null : { label: '다시 저장', run: again } });
    }
  }, [load]);

  const change: Change = useCallback(
    (next, said) => {
      const before = now.current;
      if (before === null) {
        return;
      }
      const after = next(before);
      if (after === before) {
        return;
      }
      const put = (value: TeamBook): void => {
        show(value);
        dirty.current = true;
        void save();
      };
      put(after);
      const undo = (): void => {
        setNotice(null);
        put(before);
      };
      setNotice(said === undefined ? null : { text: said, action: { label: '되돌리기', run: undo } });
    },
    [save, show],
  );

  const say = useCallback((text: string) => setNotice({ text, action: null }), []);

  useEffect(() => {
    const read = (): void => void load().catch((e: unknown) => now.current ?? say(e instanceof Error ? e.message : String(e)));
    read();
    addEventListener('focus', read);
    return () => removeEventListener('focus', read);
  }, [load, say]);

  useEffect(() => {
    if (notice === null || notice.action?.label === '다시 저장') {
      return;
    }
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  return { book, change, say, notice };
}
