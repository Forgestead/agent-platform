import type { IssueEventView } from '@api/common.ts';
import type { MaintainThread, MaintainTurnView } from '@api/maintain.ts';
import { useMemo } from 'react';

import { dur, fmt } from '../lib/format.ts';
import { mdLite } from '../lib/md-lite.ts';
import { isLive } from './maintain-thread.ts';

/**
 * 플랫폼 관리 창: 플랫폼 소스 저장소에서 도는 Claude 세션과의 대화(버그 확인·수정·빌드·커밋·스킬 등록).
 * 푸시와 재시작은 세션이 아니라 창 아래 버튼이 한다. 창이 열려 있는 동안만 조회한다(진행 중 2초, 저장소 상태 10초) —
 * 실시간 이벤트(SSE)를 쓰지 않는다 — 브라우저 탭마다 연결을 하나 더 열면 호스트당 연결 수 제한(6)에 닿는다.
 * 창이 떠 있으면 토스트가 가려지므로 안내는 창 안의 한 줄(`.mnote`)로 보인다(알림함에도 남는다).
 */
const STATE_NAMES: Readonly<Record<string, string>> = { DONE: '완료', FAILED: '실패', ABORTED: '중단됨' };

export function TurnView({
  turn: t,
  log,
  running,
  now,
  onAbort,
}: {
  readonly turn: MaintainTurnView;
  readonly log: readonly IssueEventView[];
  readonly running: MaintainThread['running'] | null;
  readonly now: number;
  readonly onAbort: (id: number) => void;
}) {
  const answer = useMemo(() => (t.answerMd ? mdLite(t.answerMd) : ''), [t.answerMd]);
  const question = (
    <div className="mq">
      <div className="bub">{t.question}</div>
    </div>
  );
  if (isLive(t)) {
    const since = t.startedAt ? dur(now - new Date(t.startedAt).getTime()) : '';
    return (
      <>
        {question}
        <div className="ma live">
          <div className="mlh">
            <span className="mspin" />
            <b>{t.state === 'NEW' ? '시작하는 중…' : '작업 중'}</b>
            <span className="mm">
              {since}
              {running ? ` · ${running.model}` : ''}
            </span>
            <span className="sp" />
            <button type="button" className="btn sm danger" onClick={() => onAbort(t.id)}>
              중단
            </button>
          </div>
          <div className="mlog">
            {log.map((e) => (
              <div key={e.id} className={e.kind === 'ERROR' ? 'e' : e.kind === 'TEXT' ? 't' : ''}>
                {e.kind === 'TOOL' ? '▸ ' : ''}
                {e.message ?? ''}
              </div>
            ))}
          </div>
        </div>
      </>
    );
  }
  const bad = t.state !== 'DONE';
  return (
    <>
      {question}
      <div className={`ma ${bad ? 'bad' : ''}`}>
        {answer !== '' ? <div className="md" dangerouslySetInnerHTML={{ __html: answer }} /> : null}
        {t.lastError ? <div className="merr">{t.lastError}</div> : null}
        <div className="mmeta">
          {bad ? (
            <>
              <span className={`badge ${t.state === 'ABORTED' ? 'wait' : 'err'}`}>{STATE_NAMES[t.state] ?? t.state}</span>{' '}
            </>
          ) : null}
          {t.turns ? `${t.turns}턴 · ` : ''}
          {t.elapsedMs ? `${dur(t.elapsedMs)} · ` : ''}
          {fmt(t.finishedAt ?? t.createdAt)}
        </div>
      </div>
    </>
  );
}
