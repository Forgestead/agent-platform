import type { AgentOverview, IssueSessionView, PrReviewView } from '@api/agent.ts';
import { type KeyboardEvent, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { Check, Ext, Info, Refresh, Send, Warn, X } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import type { DetailActions } from './Detail.tsx';
import { mdCached } from './md.ts';
import { abortConfirm, actionView, isActive, mergeCardView, mergeConfirm, openReviewView, replyDelivered, stateName } from './view.ts';

/** 답변·중단 뒤 다시 읽기까지(서버가 상태를 바꿀 틈) */
const AFTER_ACTION_MS = 700;

/**
 * 확인 대기면 승인·수정 요청(병합 대기면 승인 자리에 병합), 작업 중이면 안내와 「말 걸기」. 중단은 제목 옆에 있다(`AbortButton`).
 * 세션마다 새로 만든다(`key`) — 입력칸이 다른 세션에 남지 않게.
 */
export function ActionCard({
  s,
  overview,
  reviews,
  ready,
  questions,
  answers,
  actions,
  onTalk,
}: {
  readonly s: IssueSessionView;
  readonly overview: AgentOverview | null;
  readonly reviews: readonly PrReviewView[];
  readonly ready: boolean;
  /** 설계안의 「확인 필요」(마크다운). 설계 확인 대기에만 보인다 */
  readonly questions: string;
  /** 본문의 「정할 것」에서 고른 답. 승인하거나 설계를 다시 요청할 때 함께 보낸다 */
  readonly answers: string;
  readonly actions: DetailActions;
  /** 「대화」 탭을 연다 */
  readonly onTalk: () => void;
}) {
  const [note, setNote] = useState('');
  /** 답변을 보내고 목록을 다시 읽기까지(연타·한글 Enter 두 번 막기) */
  const [sending, setSending] = useState(false);
  /** 병합을 요청하고 목록을 다시 읽기까지 */
  const [merging, setMerging] = useState(false);
  const v = actionView(s, overview);
  if (!v.show) {
    return null;
  }
  const mc = mergeCardView(s);
  const open = openReviewView(reviews, s);
  /** 자동 PR 수정 전체(CI 수정 + 리뷰 지적 반영) */
  const prFixes = s.ciFixRounds + (s.reviewFixRounds ?? 0);

  const reply = async (text: string, withNote: string | undefined) => {
    if (sending || !ready) {
      return;
    }
    setSending(true);
    let ok = false;
    try {
      const r = await api.issues.reply(text, s.id, withNote);
      ok = replyDelivered(r.result);
      toast(r.result, ok ? 'ok' : 'err');
    } catch (e) {
      toast(`전송 실패: ${errorText(e)}`, 'err');
    }
    if (ok) {
      setNote('');
    }
    // 다음 목록 조회가 상태(작업 중)를 알려 줄 때까지 버튼을 막아 둔다
    setTimeout(() => {
      void actions.reloadOverview().finally(() => setSending(false));
    }, AFTER_ACTION_MS);
  };
  /** 진행: 입력칸에 쓴 글이 있으면 함께(설계 확인 → 추가 지시, 리뷰 확인 → 푸시하지 않고 그 내용부터 반영) */
  const approve = () => {
    const all = s.state === 'DESIGN_WAIT' ? [answers, note.trim()] : [note.trim()];
    void reply('진행', all.filter((x) => x !== '').join('\n\n') || undefined);
  };
  const feedback = () => {
    const t = note.trim();
    if (t !== '') {
      void reply(t, s.state === 'DESIGN_WAIT' && answers !== '' ? answers : undefined);
    }
  };
  /** 병합: 보여 준 head SHA 를 함께 보낸다 — 그 사이 head 가 바뀌었으면 서버가 거부한다(§1-4). */
  const merge = async () => {
    if (merging || !ready || s.headSha === null || !confirm(mergeConfirm(s, open))) {
      return;
    }
    setMerging(true);
    try {
      const r = await api.issues.merge(s.id, s.headSha);
      toast(r.result, r.ok ? 'ok' : 'err');
    } catch (e) {
      toast(`병합 요청 실패: ${errorText(e)}`, 'err');
    }
    setTimeout(() => {
      void actions.reloadOverview().finally(() => setMerging(false));
    }, AFTER_ACTION_MS);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      feedback();
    }
  };
  const blocked = v.blocked || sending || !ready;
  // 지적이 남았으면 병합이 먼저 눌리지 않게 「지적 수정 요청」을 앞세운다
  const mergeCls = open === null ? 'btn primary' : 'btn';

  let q;
  if (s.state === 'DESIGN_WAIT') {
    q = (
      <>
        <b>설계안을 확인해 주세요.</b> 승인하면 이 설계대로 코드를 수정합니다.{' '}
        {answers === '' ? '입력한 내용은' : '선택한 답과 입력한 내용은'} 추가 지시로 함께 전달됩니다.
      </>
    );
  } else if (s.state === 'REVIEW_WAIT') {
    q = (
      <>
        <b>변경 내용을 확인해 주세요.</b> 승인하면 이슈 브랜치(<code>fix/이슈번호</code> 등)로 커밋·푸시하고{' '}
        {/* 세션의 prAutomation 은 PUSHING 에서 떠 두므로 리뷰 확인에서는 지금 설정을 본다(§7) */}
        {overview?.prAutomation
          ? 'PR을 올린 뒤 CI와 리뷰를 지켜봅니다(통과하면 병합 대기로 알립니다 — 자동 병합을 켰으면 조건을 모두 지난 PR은 봇이 병합합니다).'
          : 'Draft PR을 만듭니다.'}{' '}
        내용을 입력하고 승인하면 푸시하지 않고 그 내용부터 반영합니다. 「검증」이라고만 입력하고 수정을 요청하면 수정 없이 검증만 다시
        실행합니다.
      </>
    );
  } else if (s.state === 'MERGE_WAIT') {
    q = (
      <>
        <b>병합 대기</b> — {s.waitReason ?? '사람의 확인을 기다립니다'}. 「병합」은 PR head <code>{mc.sha7}</code> 그대로일 때만{' '}
        <code>{mc.base}</code>에 병합하고 이슈를 닫습니다. 피드백을 보내면 같은 수정 세션이 수정해 PR에 커밋을 추가합니다.
        {mc.blocked ? ' 저장소 보호 규칙(승인 필요 등) 때문에 봇이 병합할 수 없습니다 — GitHub에서 병합하면 봇이 알아채고 정리합니다.' : ''}
        {mc.dirty ? ' 충돌은 GitHub에서 해결해 주세요 — 봇이 기준 브랜치를 합쳐 주지 않습니다.' : ''}
        <span className="aci" id="aCi">
          {mc.ci}
        </span>
        {mc.gate !== null ? (
          <span className="agate" id="aGate">
            {mc.gate}
          </span>
        ) : null}
      </>
    );
  } else if (s.state === 'CI_WAIT') {
    q = (
      <>
        <b>CI 확인 중</b> — 1분마다 PR의 CI를 봅니다{prFixes ? `(자동 수정 ${prFixes}회 함)` : ''}. 실패하면 같은 수정 세션이 수정해 커밋을
        더하고, 통과하면 리뷰(리뷰 수준이 「끔」이면 건너뜁니다)와 병합 관문을 거쳐 병합 대기로 알리거나 자동 병합합니다. 「PR과 CI」에서
        체크·리뷰 기록·병합 관문을 볼 수 있습니다.
      </>
    );
  } else if (s.state === 'PR_REVIEWING') {
    q = (
      <>
        <b>PR 리뷰 중</b> — CI가 통과해 이 PR의 변경을 리뷰하고 있습니다. 병합을 막는 지적이 있으면 같은 수정 세션이 수정해 커밋을
        추가하고(다시 CI → 리뷰), 없으면 병합 관문을 보고 병합 대기로 알리거나 자동 병합합니다. 끝나면 「PR과 CI」에 리뷰 기록과 병합 관문이
        남습니다.
      </>
    );
  } else if (s.state === 'PR_FIXING') {
    q = (
      <>
        <b>PR 수정 중</b> — CI 실패·리뷰 지적·피드백을 같은 수정 세션이 수정해 PR에 커밋을 추가합니다. 활동 로그에서 실시간으로 볼 수
        있습니다.
      </>
    );
  } else if (s.state === 'MERGING') {
    q = (
      <>
        <b>{s.mergeAttemptKind === 'auto' ? '자동 병합 중' : '병합 중'}</b> — GitHub에 병합을 요청했습니다
        {s.mergeAttemptKind === 'auto' ? '(병합 관문을 모두 지나 봇이 요청)' : ''}. 끝나면 이슈를 닫고 브랜치·작업트리를 정리합니다.
      </>
    );
  } else if (s.state === 'NEW') {
    q = '대기열에 있습니다. 앞선 세션이 끝나면 자동으로 시작합니다.';
  } else if (s.state === 'PREPARING') {
    q = (
      <>
        <b>선분석 중</b> — 앞선 세션이 확인을 기다리는 동안 이 이슈를 미리 분석하고 있습니다.
      </>
    );
  } else if (s.state === 'READY') {
    q = (
      <>
        <b>설계가 준비되었습니다.</b> 앞선 세션이 끝나면 자동으로 설계 확인을 요청합니다. 설계안은 미리 읽을 수 있습니다.
      </>
    );
  } else {
    q = (
      <>
        <b>{stateName(s.state)}</b> — 에이전트가 작업 중입니다. 활동 로그에서 실시간으로 볼 수 있습니다.
      </>
    );
  }
  return (
    <section className={`act ${v.waiting ? 'wait' : ''}`} id="act">
      <div className="in">
        <div className="q">
          <span className="ic">
            {v.waiting ? (
              <Info />
            ) : (
              <span style={{ color: 'var(--run)' }}>
                <Refresh />
              </span>
            )}
          </span>
          <span id="aQ">{q}</span>
        </div>
        {open !== null ? (
          <div className="callout err openrv" id="aOpenReview">
            <span className="ic">
              <Warn />
            </span>
            <div>
              <b>{open.title}</b>
              <ul>
                {open.findings.map((f, i) => (
                  <li key={i}>
                    <code>{f.where}</code> {f.summary}
                  </li>
                ))}
                {open.more > 0 ? <li>외 {open.more}건은 「PR과 CI」에서 볼 수 있습니다.</li> : null}
              </ul>
            </div>
          </div>
        ) : null}
        {s.state === 'DESIGN_WAIT' && questions !== '' ? (
          <div className="asks" id="aAsk">
            <h3>확인할 점</h3>
            <div className="md" dangerouslySetInnerHTML={{ __html: mdCached(questions) }} />
          </div>
        ) : null}
        {v.waiting ? (
          <textarea
            className="in"
            id="fbIn"
            aria-label="답변이나 수정할 내용"
            placeholder={s.state === 'MERGE_WAIT' ? '수정할 내용을 입력하세요' : '답변이나 수정할 내용을 입력하세요'}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={onKey}
          />
        ) : null}
        <div className="btns">
          {v.waiting ? (
            <>
              {open !== null ? (
                <button
                  type="button"
                  className="btn primary"
                  id="btnFixOpen"
                  disabled={blocked}
                  onClick={() => void reply(open.request, undefined)}
                >
                  <Send />
                  지적 수정 요청
                </button>
              ) : null}
              {s.state !== 'MERGE_WAIT' ? (
                <button type="button" className="btn primary" id="btnApprove" disabled={blocked} onClick={approve}>
                  <Check />
                  {s.state === 'DESIGN_WAIT' ? '승인하고 개발 시작' : note.trim() === '' ? '승인하고 PR 올리기' : '입력한 내용 반영'}
                </button>
              ) : mc.blocked && mc.prUrl !== null ? (
                // 보호 규칙에 막힌 병합은 봇의 호출이 어차피 거부된다 — GitHub 에서 병합하면 다음 확인이 알아채고 정리한다(정한 것 (bi))
                <a className={mergeCls} id="btnMergeGh" href={mc.prUrl} target="_blank" rel="noreferrer">
                  <Ext />
                  GitHub에서 병합
                </a>
              ) : (
                <button
                  type="button"
                  className={mergeCls}
                  id="btnMerge"
                  disabled={blocked || merging || s.headSha === null}
                  onClick={() => void merge()}
                >
                  <Check />
                  병합 <code>{mc.sha7}</code>
                </button>
              )}
              <button type="button" className="btn" id="btnFb" disabled={blocked} onClick={feedback}>
                <Send />
                {s.state === 'DESIGN_WAIT' ? '설계 다시 요청' : '수정 요청'} <span className="kbd">⏎</span>
              </button>
            </>
          ) : (
            <button type="button" className="btn" id="btnTalkOpen" onClick={onTalk}>
              <Send />말 걸기
            </button>
          )}
          <span className="note" id="aNote">
            {v.note}
          </span>
        </div>
      </div>
    </section>
  );
}

/** 끝나지 않은 세션의 「중단」 */
export function AbortButton({
  s,
  ready,
  actions,
}: {
  readonly s: IssueSessionView;
  readonly ready: boolean;
  readonly actions: DetailActions;
}) {
  const [aborting, setAborting] = useState(false);
  if (!isActive(s.state)) {
    return null;
  }
  const abort = async () => {
    if (aborting || !ready || !confirm(abortConfirm(s))) {
      return;
    }
    setAborting(true);
    try {
      toast((await api.issues.abort(s.id)).result);
    } catch (e) {
      toast(`중단 실패: ${errorText(e)}`, 'err');
    }
    setTimeout(() => {
      void actions.reloadOverview().finally(() => setAborting(false));
    }, AFTER_ACTION_MS);
  };
  return (
    <button type="button" className="btn danger sm" id="btnAbort" disabled={aborting || !ready} onClick={() => void abort()}>
      <X />
      중단
    </button>
  );
}
