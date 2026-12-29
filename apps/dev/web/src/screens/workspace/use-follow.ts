import { useEffect, useRef } from 'react';

import { useEvery } from '../../lib/awake.tsx';
import { useOnShow, useRefresh } from '../../lib/changes.ts';
import { KEYS, readJson, writeText } from '../../lib/storage.ts';
import { toast } from '../../ui/toast.tsx';
import type { Composer } from './use-composer.ts';
import { type Conversation, enabledOf } from './use-conversation.ts';
import type { InputText } from './use-input-text.ts';
import { isLiveTurn, parseHash } from './view.ts';
import { DRAFT_MARK, readDraft, readQuote } from './view-input.ts';

/** 화면 밖에서 오는 것을 따라간다: 처음 읽기, 주기 조회, 바뀐 주소, 넘겨받은 글과 인용. */
export function useFollow(
  hash: string,
  input: InputText,
  conversation: Conversation,
  addQuote: Composer['addQuote'],
  asleep: boolean,
): void {
  const { setText, afterText, issueRef } = input;
  const { ovRef, selRef, convRef, fullPending, firstLoaded, ready, toldMissing, ownHash, pendingHash, mountHash } = conversation;
  const { loadThreads, loadThread, selectThread, selectWs, loadOverview, loadProjects } = conversation;
  const asleepRef = useRef(asleep);
  asleepRef.current = asleep;

  // ── 넘겨받은 글(ws.draft): 입력칸에 넣기만 하고 보내는 것은 사용자가
  const takeDraft = () => {
    const d = readDraft(readJson<unknown>(KEYS.wsDraft), Date.now());
    if (d === null) {
      return;
    }
    writeText(KEYS.wsDraft, null);
    if (selRef.current !== null) {
      selectThread(null);
    }
    setText(d.text);
    issueRef.current = d.session;
    afterText.current = (el) => {
      el.focus();
      const mark = d.text.indexOf(DRAFT_MARK);
      if (mark >= 0) {
        el.setSelectionRange(mark, mark + DRAFT_MARK.length);
      }
      el.scrollTop = 0;
    };
    const many = (enabledOf(ovRef.current)?.workspaces.length ?? 0) > 1;
    toast(`${d.from}을 입력칸에 넣었습니다 — ${many ? '폴더를 선택하고 ' : ''}할 일을 입력해 보내세요.`, 'ok');
  };

  useEffect(() => {
    void loadOverview();
    void (async () => {
      await ready.current?.promise;
      firstLoaded.current = true;
      const p = pendingHash.current;
      pendingHash.current = null;
      if (p !== null) {
        followHash(p);
      }
      takeDraft();
    })();
    void loadProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 처음 한 번
  }, []);
  useRefresh(['projects'], loadProjects);
  // 같은 문서의 다른 화면(리서치·에이전트)이 넘겨준 글은 storage 이벤트가 오지 않는다 — 다시 보일 때 읽는다
  useOnShow(() => {
    if (firstLoaded.current) {
      takeDraft();
    }
  });
  useEvery(() => {
    void loadOverview();
    if (!isLiveTurn(convRef.current.turns.at(-1))) {
      void loadThreads();
    }
  }, 15_000);
  useEvery(() => {
    const c = convRef.current;
    if (isLiveTurn(c.turns.at(-1))) {
      void loadThread(true);
    } else if (c.thread !== null && !c.loaded && fullPending.current === null) {
      void loadThread(false); // 처음 읽기가 실패했다(연결 오류) — 「불러오는 중…」에 머물지 않게 다시
    }
  }, 2000);

  // 주소의 #w=…&t=… 가 바뀌면(알림 링크·뒤로 가기) 그것으로. 목록에 없으면 목록을 새로 받아 한 번 더 보고, 그래도 없으면 알린다
  const followHash = (hash: string) => {
    const h = parseHash(hash);
    if (h.w === null || (h.w === selRef.current && h.t === convRef.current.thread)) {
      return;
    }
    const w = h.w;
    const has = () => enabledOf(ovRef.current)?.workspaces.some((x) => x.id === w) === true;
    if (has()) {
      void selectWs(w, h.t ?? undefined);
      return;
    }
    void (async () => {
      await loadOverview();
      if (has()) {
        void selectWs(w, h.t ?? undefined);
      } else if (toldMissing.current !== w) {
        toldMissing.current = w;
        toast(`폴더(#${w})를 찾을 수 없습니다.`, 'err');
      }
    })();
  };
  useEffect(() => {
    if (firstLoaded.current) {
      followHash(hash);
    } else if (hash !== mountHash.current && hash !== ownHash.current) {
      pendingHash.current = hash; // 처음 읽기가 끝나면 이것으로(처음 읽기가 고른 것이 주소를 덮어써도)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 주소가 바뀔 때만
  }, [hash]);

  // 다른 브라우저 탭이 넘겨준 글 · 떼어 낸 파일 창에서 긁은 인용. 듣는 것은 처음 한 번 걸고, 부르는 함수는 지금 그린 것을 쓴다
  // (처음 그린 addQuote 는 처음의 배치 — 파일만 크게·좁은 폭 — 를 보아 인용이 숨은 입력칸에 들어갔다)
  const storageRef = useRef<(e: StorageEvent) => void>(() => {});
  storageRef.current = (e: StorageEvent) => {
    if (e.newValue === null) {
      return;
    }
    if (e.key === KEYS.wsDraft && !asleepRef.current && firstLoaded.current) {
      takeDraft();
    } else if (e.key === KEYS.wsQuote && !asleepRef.current) {
      let raw: unknown = null;
      try {
        raw = JSON.parse(e.newValue);
      } catch {
        return;
      }
      const q = readQuote(raw);
      if (q !== null && q.ws === selRef.current) {
        writeText(KEYS.wsQuote, null);
        addQuote(q.text, q.inline);
      }
    }
  };
  useEffect(() => {
    const onStorage = (e: StorageEvent) => storageRef.current(e);
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
}
