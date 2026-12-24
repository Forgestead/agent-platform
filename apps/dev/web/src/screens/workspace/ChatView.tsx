import type { MouseEvent } from 'react';

import { SentImages } from '../../ui/attachments.tsx';
import { Plus, Terminal } from '../../ui/icons.tsx';
import { DoneTurn, LiveTurn, type TurnActions } from './Turns.tsx';
import type { Conversation } from './use-conversation.ts';
import type { FilesApi } from './use-files.ts';
import type { InputText } from './use-input-text.ts';
import type { WorkspaceLayout } from './use-layout.ts';
import { isLiveTurn, MODE_KO } from './view.ts';
import type { DialogOpen } from './WorkspaceDialog.tsx';

const HINTS = ['이 폴더가 어떤 구조인지 살펴보고 요약해 줘', '최근에 바뀐 내용을 정리해 줘', 'README를 읽고 실행 방법을 알려 줘'];

/** 대화 영역: 차례들, 또는 비었을 때의 안내. */
export function ChatView({
  conversation,
  input,
  layout,
  actions,
  onRevert,
  onOpenFile,
  onDialog,
}: {
  readonly conversation: Conversation;
  readonly input: InputText;
  readonly layout: WorkspaceLayout;
  readonly actions: TurnActions;
  readonly onRevert: (turn: number) => void;
  readonly onOpenFile: FilesApi['openFile'];
  readonly onDialog: (open: DialogOpen) => void;
}) {
  const { ov, cur, conv, projects, busyTurns } = conversation;
  const { setText, afterText } = input;
  const { chatRef, atBottom } = layout;
  const off = ov !== null && !ov.enabled;
  const lastTurn = conv.turns.at(-1);

  // 대화 영역의 위임 클릭: 바뀐 파일(data-open·data-turn) · 되돌리기(data-revert)
  const onChatClick = (e: MouseEvent) => {
    const t = e.target instanceof Element ? e.target : null;
    if (t === null) {
      return;
    }
    const rv = t.closest('[data-revert]');
    if (rv instanceof HTMLElement) {
      onRevert(Number(rv.dataset.revert));
      return;
    }
    const a = t.closest('[data-open]');
    if (a instanceof HTMLElement && a.dataset.open !== undefined) {
      e.preventDefault();
      onOpenFile(a.dataset.open, null, Number(a.dataset.turn) || null);
    }
  };

  return (
    <div
      className="wchat"
      id="wsChat"
      ref={chatRef}
      onClick={onChatClick}
      onScroll={() => {
        const b = chatRef.current;
        if (b !== null) {
          atBottom.current = b.scrollHeight - b.scrollTop - b.clientHeight < 90;
        }
      }}
    >
      {cur === null ? (
        <div className="wempty">
          <div className="wic">
            <Terminal size={22} />
          </div>
          <b>작업 공간</b>
          <div>
            {off ? (
              '작업 공간이 꺼져 있습니다.'
            ) : (
              <>
                폴더를 등록하면 그 폴더에서 Claude 세션과 대화하며 일할 수 있습니다 — 파일 수정, 명령·실험 실행, 질문.
                <br />
                이슈를 만들지 않고 바로 소통하며 처리하는 길이고, 대화는 작업 공간마다 따로 이어집니다.
              </>
            )}
          </div>
          {off || ov === null ? null : (
            <button type="button" className="btn primary" onClick={() => onDialog({ editId: null, n: Date.now() })}>
              <Plus />
              작업 공간 추가
            </button>
          )}
        </div>
      ) : conv.turns.length === 0 ? (
        conv.thread !== null ? (
          <div className="wempty">
            <div>불러오는 중…</div>
          </div>
        ) : (
          <div className="wempty">
            <div className="wic">
              <Terminal size={22} />
            </div>
            <b>{cur.name}</b>
            <div>
              이 폴더에서 할 일을 적으면 세션이 바로 시작합니다. 같은 대화는 맥락을 이어 가고, 왼쪽의 「새 대화」는 새 세션으로 시작합니다.
              <br />
              실행 방식: <b>{MODE_KO[cur.mode] ?? cur.mode}</b>
              {cur.mode === 'ask' ? ' — 파일 수정·명령 실행 전에 여기서 허용/거부를 묻습니다.' : ' — 확인 없이 바로 진행됩니다.'}
              {cur.skills.length > 0 ? (
                <>
                  <br />
                  스킬: {cur.skills.join(', ')}
                </>
              ) : null}
            </div>
            <div className="whints">
              {HINTS.map((x) => (
                <button
                  type="button"
                  key={x}
                  className="chip"
                  onClick={() => {
                    setText(x);
                    afterText.current = (el) => el.focus();
                  }}
                >
                  {x}
                </button>
              ))}
            </div>
          </div>
        )
      ) : (
        conv.turns.map((t) => (
          <div key={t.id} className="wturn">
            <div className="wq">
              <div className="bub">{t.question}</div>
              <SentImages names={t.attachments} base={`/api/workspaces/turns/${t.id}/attach`} />
            </div>
            {isLiveTurn(t) ? (
              <LiveTurn
                t={t}
                events={t === lastTurn ? conv.events : []}
                running={conv.running}
                aborting={busyTurns.has(t.id)}
                actions={actions}
              />
            ) : (
              <DoneTurn t={t} canRegister={projects.length > 0} reverting={busyTurns.has(t.id)} actions={actions} />
            )}
          </div>
        ))
      )}
    </div>
  );
}
