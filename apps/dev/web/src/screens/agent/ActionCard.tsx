import type { AgentOverview, IssueSessionView } from '@api/agent.ts';
import { type KeyboardEvent, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { Check, Ext, Info, Refresh, Send, X } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import type { DetailActions } from './Detail.tsx';
import { abortConfirm, actionView, mergeCardView, mergeConfirm, replyDelivered, stateName } from './view.ts';

/** 답변·중단 뒤 다시 읽기까지(서버가 상태를 바꿀 틈) */
const AFTER_ACTION_MS = 700;

/**
 * 확인 대기면 진행·피드백(병합 대기면 「진행」 자리에 병합), 작업 중이면 안내, 끝나지 않은 세션은 중단.
 * 세션마다 새로 만든다(`key`) — 입력칸이 다른 세션에 남지 않게.
 */
export function ActionCard({
  s,
  overview,
  ready,
  actions,
  onTalk,
}: {
  readonly s: IssueSessionView;
  readonly overview: AgentOverview | null;
  readonly ready: boolean;
  readonly actions: DetailActions;
  /** 「대화」 탭을 연다 */
  readonly onTalk: () => void;
}) {
  const [note, setNote] = useState('');
  /** 답변을 보내고 목록을 다시 읽기까지(연타·한글 Enter 두 번 막기) */
  const [sending, setSending] = useState(false);
  const [aborting, setAborting] = useState(false);
  /** 병합을 요청하고 목록을 다시 읽기까지 */
  const [merging, setMerging] = useState(false);
  const v = actionView(s, overview);
  if (!v.show) {
    return null;
  }
  const mc = mergeCardView(s);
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
  const approve = () => void reply('진행', note.trim() || undefined);
  const feedback = () => {
    const t = note.trim();
    if (t !== '') {
      void reply(t, undefined);
    }
  };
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
  /** 병합: 보여 준 head SHA 를 함께 보낸다 — 그 사이 head 가 바뀌었으면 서버가 거부한다(§1-4). */
  const merge = async () => {
    if (merging || !ready || s.headSha === null || !confirm(mergeConfirm(s))) {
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

  let q;
  if (s.state === 'DESIGN_WAIT') {
    q = (
      <>
        <b>설계안을 확인해 주세요.</b> 「진행」이면 이 설계대로 코드를 수정합니다(입력칸에 쓴 글은 추가 지시로 함께 전달). 피드백을 보내면
        설계를 다시 정리합니다.
      </>
    );
  } else if (s.state === 'REVIEW_WAIT') {
    q = (
      <>
        <b>변경 내용을 확인해 주세요.</b> 「진행」이면 이슈 브랜치(<code>fix/이슈번호</code> 등)로 커밋·푸시하고{' '}
        {/* 세션의 prAutomation 은 PUSHING 에서 떠 두므로 리뷰 확인에서는 지금 설정을 본다(§7) */}
        {overview?.prAutomation
          ? 'PR 을 올린 뒤 CI 와 리뷰를 지켜봅니다(통과하면 병합 대기로 알립니다 — 자동 병합을 켰으면 조건을 모두 지난 PR 은 봇이 병합합니다).'
          : 'Draft PR을 만듭니다.'}{' '}
        입력칸에 글을 쓴 채 「진행」을 누르면 푸시하지 않고 그 내용부터 반영합니다. 피드백을 보내면 추가 수정하고,
        「검증」「재검증」이라고만 보내면 수정 없이 검증만 다시 돌립니다.
      </>
    );
  } else if (s.state === 'MERGE_WAIT') {
    q = (
      <>
        <b>병합 대기</b> — {s.waitReason ?? '사람의 확인을 기다립니다'}. 「병합」은 PR head <code>{mc.sha7}</code> 그대로일 때만{' '}
        <code>{mc.base}</code> 에 병합하고 이슈를 닫습니다. 피드백을 보내면 같은 수정 세션이 고쳐 PR 에 커밋을 더합니다.
        {mc.blocked
          ? ' 저장소 보호 규칙(승인 필요 등) 때문에 봇이 병합할 수 없습니다 — GitHub 에서 병합하면 봇이 알아채고 정리합니다.'
          : ''}
        {mc.dirty ? ' 충돌은 GitHub 에서 풀어 주세요 — 봇이 기준 브랜치를 합쳐 주지 않습니다.' : ''}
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
        <b>CI 확인 중</b> — 1분마다 PR 의 CI 를 봅니다{prFixes ? `(자동 수정 ${prFixes}회 함)` : ''}. 실패하면 같은 수정 세션이 고쳐 커밋을
        더하고, 통과하면 리뷰(리뷰 수준이 「끔」이면 건너뜁니다)와 병합 관문을 거쳐 병합 대기로 알리거나 자동 병합합니다. 「PR」 탭에서
        체크·리뷰 기록·병합 관문을 볼 수 있습니다.
      </>
    );
  } else if (s.state === 'PR_REVIEWING') {
    q = (
      <>
        <b>PR 리뷰 중</b> — CI 가 통과해 이 PR 의 변경을 리뷰하고 있습니다. 병합을 막는 지적이 있으면 같은 수정 세션이 고쳐 커밋을
        더하고(다시 CI → 리뷰), 없으면 병합 관문을 보고 병합 대기로 알리거나 자동 병합합니다. 끝나면 「PR」 탭에 리뷰 기록과 병합 관문이
        남습니다.
      </>
    );
  } else if (s.state === 'PR_FIXING') {
    q = (
      <>
        <b>PR 수정 중</b> — CI 실패·리뷰 지적·피드백을 같은 수정 세션이 고쳐 PR 에 커밋을 더합니다. 활동 로그에서 실시간으로 볼 수 있습니다.
      </>
    );
  } else if (s.state === 'MERGING') {
    q = (
      <>
        <b>{s.mergeAttemptKind === 'auto' ? '자동 병합 중' : '병합 중'}</b> — GitHub 에 병합을 요청했습니다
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
        <b>설계가 준비되었습니다.</b> 앞선 세션이 끝나면 자동으로 설계 확인을 요청합니다. 설계안 탭에서 미리 볼 수 있습니다.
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
        {v.waiting ? (
          <textarea
            className="in"
            id="fbIn"
            placeholder={
              s.state === 'MERGE_WAIT'
                ? 'PR 에 더할 피드백. Enter 보내기 · Shift+Enter 줄바꿈 (병합은 「병합」 버튼)'
                : '피드백을 쓰면 설계/수정에 반영됩니다. Enter 보내기 · Shift+Enter 줄바꿈'
            }
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={onKey}
          />
        ) : null}
        <div className="btns">
          {v.waiting ? (
            <>
              {s.state !== 'MERGE_WAIT' ? (
                <button type="button" className="btn primary" id="btnApprove" disabled={blocked} onClick={approve}>
                  <Check />
                  진행
                </button>
              ) : mc.blocked && mc.prUrl !== null ? (
                // 보호 규칙에 막힌 병합은 봇의 호출이 어차피 거부된다 — GitHub 에서 병합하면 다음 확인이 알아채고 정리한다(정한 것 (bi))
                <a className="btn primary" id="btnMergeGh" href={mc.prUrl} target="_blank" rel="noreferrer">
                  <Ext />
                  GitHub 에서 병합
                </a>
              ) : (
                <button
                  type="button"
                  className="btn primary"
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
                피드백 보내기 <span className="kbd">⏎</span>
              </button>
            </>
          ) : (
            <button type="button" className="btn" id="btnTalkOpen" onClick={onTalk}>
              <Send />말 걸기
            </button>
          )}
          <button type="button" className="btn danger" id="btnAbort" disabled={aborting || !ready} onClick={() => void abort()}>
            <X />
            중단
          </button>
          <span className="note" id="aNote">
            {v.note}
          </span>
        </div>
      </div>
    </section>
  );
}
