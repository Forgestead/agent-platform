import type { HarnessStatusView } from '@api/harness.ts';
import { CHAT_MODES, type ChatMode } from '@api/research.ts';
import type { KeyboardEvent, RefObject } from 'react';

import { hrefOf } from '../../lib/router.ts';
import { AppLink } from '../../ui/bits.tsx';
import { X } from '../../ui/icons.tsx';
import { MODE_HINTS, MODE_LABELS } from './mode.ts';

/** 연구팀에 하는 말의 상대: 답하는 Manager 글이나 맡긴 작업의 이름. */
export interface TeamTarget {
  readonly about: string;
}

/**
 * 아래에 붙는 입력 칸. 「보내기」(Enter)는 대화의 Claude 에게, 「연구팀에 맡기기」는 지금 대화와 함께 연구팀에 보낸다.
 * `target` 이 있으면 연구팀에 바로 말하는 중이다(되물은 것에 답하기, 맡긴 작업에 말하기).
 */
export function Composer({
  id,
  inputRef,
  text,
  onText,
  mode,
  onMode,
  runBlocked,
  missing,
  busy,
  target,
  onCancelTarget,
  team,
  onSend,
  onHandOff,
}: {
  readonly id: string;
  readonly inputRef: RefObject<HTMLTextAreaElement | null>;
  readonly text: string;
  readonly onText: (text: string) => void;
  readonly mode: ChatMode;
  readonly onMode: (mode: ChatMode) => void;
  /** 「실행」을 못 쓰는 이유(Windows, Linux 에 bubblewrap, socat 없음). 쓸 수 있으면 null. */
  readonly runBlocked: string | null;
  readonly missing: boolean;
  readonly busy: boolean;
  readonly target: TeamTarget | null;
  readonly onCancelTarget: () => void;
  readonly team: HarnessStatusView | null;
  readonly onSend: () => void;
  readonly onHandOff: () => void;
}) {
  const empty = text.trim() === '';
  const teamOff = team !== null && !team.enabled;
  const runNoteId = `${id}-run-off`;
  const teamNoteId = `${id}-team-off`;
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !e.altKey) {
      e.preventDefault();
      onSend();
    }
  };
  return (
    <div className="composer">
      <div className="composer-box">
        {target === null ? null : (
          <div className="composer-to">
            <span className="chip sm accent">연구팀에게</span>
            <span className="composer-about">{target.about}</span>
            <button type="button" className="icon-btn bare sm" aria-label="연구팀에 말하기 취소" onClick={onCancelTarget}>
              <X size={13} />
            </button>
          </div>
        )}
        <label className="sr-only" htmlFor={id}>
          메시지
        </label>
        <textarea
          id={id}
          ref={inputRef}
          className="composer-in"
          rows={Math.min(8, Math.max(2, text.split('\n').length))}
          value={text}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={onKey}
          disabled={missing}
          placeholder={
            missing
              ? '프로젝트 폴더가 없어 대화할 수 없습니다'
              : target === null
                ? '질문하거나 할 일을 적어 주세요 (Enter 보내기)'
                : '연구팀에 전할 내용을 적어 주세요 (Enter 보내기)'
          }
        />
        <div className="composer-row">
          {target === null ? (
            <div className="seg sm chat-mode" role="group" aria-label="이번 차례의 모드">
              {CHAT_MODES.map((m) => {
                const off = m === 'RUN' && runBlocked !== null;
                return (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={mode === m}
                    disabled={off}
                    onClick={() => onMode(m)}
                    title={off ? undefined : MODE_HINTS[m]}
                    aria-describedby={off ? runNoteId : undefined}
                  >
                    {MODE_LABELS[m]}
                  </button>
                );
              })}
            </div>
          ) : null}
          <span className="sp" />
          {target === null ? (
            <button
              type="button"
              className="btn"
              onClick={onHandOff}
              disabled={missing || busy || empty || team === null || teamOff}
              aria-describedby={teamOff ? teamNoteId : undefined}
              title={teamOff ? undefined : '이 내용을 지금 대화와 함께 연구팀에 맡깁니다. 결과는 다른 에이전트의 검증을 거칩니다'}
            >
              연구팀에 맡기기
            </button>
          ) : null}
          <button type="button" className="btn primary" onClick={onSend} disabled={missing || busy || empty}>
            {busy ? <span className="spin" aria-hidden="true" /> : null} 보내기
          </button>
        </div>
        {runBlocked === null ? null : (
          <p id={runNoteId} className="hint">
            {runBlocked}
          </p>
        )}
        {teamOff ? (
          <p id={teamNoteId} className="hint">
            연구팀에 맡길 수 없습니다. {team.reason} {team.governance ? null : <AppLink href={hrefOf('start')}>연구 방향 정하기</AppLink>}
          </p>
        ) : null}
      </div>
    </div>
  );
}
