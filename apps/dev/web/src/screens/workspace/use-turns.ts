import type { WorkspaceTurnView } from '@api/workspace.ts';
import { type RefObject, useMemo, useRef } from 'react';

import { api } from '../../lib/api.ts';
import { toast } from '../../ui/toast.tsx';
import type { AskAct } from './Asks.tsx';
import type { TurnActions } from './Turns.tsx';
import type { Conversation } from './use-conversation.ts';
import type { FilePanelApi } from './use-file-panel.ts';
import { isLiveTurn } from './view.ts';
import { revertWhat } from './view-files.ts';

/** 차례와 확인에 하는 일: 중단, 되돌리기, 확인에 답하기, 답변 복사, 이슈로 등록. */
export function useTurns(conversation: Conversation, panelRef: RefObject<FilePanelApi | null>, setRiTurn: (t: WorkspaceTurnView) => void) {
  const { convRef, busyRef, decided, putConv, markBusy, loadThread, loadOverview } = conversation;

  const abortTurn = async (id: number) => {
    if (busyRef.current.has(id) || !confirm('진행 중인 작업을 중단할까요?\n그때까지 변경한 내용은 폴더에 그대로 남습니다.')) {
      return;
    }
    markBusy(id, true);
    try {
      const r = await api.workspace.abort(id);
      toast(r.result, r.ok ? '' : 'err');
    } catch {
      toast('중단 요청 실패', 'err');
    } finally {
      markBusy(id, false);
    }
    void loadThread(true);
  };

  const revertTurn = async (id: number) => {
    if (busyRef.current.has(id)) {
      return;
    }
    if (isLiveTurn(convRef.current.turns.at(-1))) {
      toast('요청을 처리하는 중에는 되돌릴 수 없습니다.', 'warn');
      return;
    }
    const t = convRef.current.turns.find((x) => x.id === id);
    if (t === undefined) {
      return;
    }
    if (
      !confirm(
        `이 요청이 바꾼 ${revertWhat(t.changed)} 요청 전 상태로 되돌릴까요?\n\n· 새로 만든 파일은 삭제하고, 수정하거나 삭제한 파일은 요청 전 내용으로 되돌립니다.\n· 이 요청 뒤에 다시 바뀐 파일은 건드리지 않고 건너뜁니다.\n· 셸 명령이 폴더 밖에 한 일(설치·서버 변경 등)은 되돌리지 못합니다.`,
      )
    ) {
      return;
    }
    markBusy(id, true);
    try {
      const r = await api.workspace.revert(id);
      toast(r.result, r.ok ? 'ok' : 'err');
    } catch {
      toast('되돌리기 요청 실패', 'err');
    } finally {
      markBusy(id, false);
    }
    await loadThread(false);
    panelRef.current?.reload();
  };

  const decide = async (id: number, act: AskAct, message: string) => {
    if (decided.current.has(id)) {
      return;
    }
    decided.current.add(id);
    putConv({ ...convRef.current, pending: convRef.current.pending.filter((p) => p.id !== id) });
    let sent = false;
    try {
      const r = await api.workspace.decide(id, act !== 'deny', act === 'always', act === 'deny' && message !== '' ? message : null);
      sent = r.ok;
      if (!r.ok) {
        toast(r.result, 'warn');
      }
    } catch {
      toast('확인을 보내지 못했습니다 — 카드가 다시 뜨면 다시 답하세요', 'err');
    }
    if (!sent) {
      // 서버가 아직 기다리고 있으면 다음 조회에 카드가 다시 뜬다(이미 끝난 확인은 서버 목록에 없어 뜨지 않는다)
      decided.current.delete(id);
    }
    void loadThread(true);
    void loadOverview();
  };

  const turnActions = useRef<TurnActions>({ onAbort: () => {}, onCopy: () => {}, onRegister: () => {} });
  turnActions.current = {
    onAbort: (id) => void abortTurn(id),
    onCopy: (t) => {
      navigator.clipboard.writeText(t.answerMd ?? '').then(
        () => toast('답변을 복사했습니다', 'ok'),
        () => toast('복사 실패', 'err'),
      );
    },
    onRegister: (t) => setRiTurn(t),
  };
  const actions = useMemo<TurnActions>(
    () => ({
      onAbort: (id) => turnActions.current.onAbort(id),
      onCopy: (t) => turnActions.current.onCopy(t),
      onRegister: (t) => turnActions.current.onRegister(t),
    }),
    [],
  );

  return { revertTurn, decide, actions };
}
