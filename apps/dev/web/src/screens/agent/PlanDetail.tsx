import type { ActionResult } from '@api/common.ts';
import type { PlanIssuesInput, PlanView } from '@api/plan.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { toast } from '../../ui/toast.tsx';
import { mdCached } from '../research/md.ts';
import { isOpen, issueBadge, move, PLAN_BADGE } from './view-plan.ts';

type Draft = PlanIssuesInput['issues'][number];

/** 목표와 계획: 목표와 요약, 이슈 목록(승인 전에는 고칠 수 있다), 다음 행동. */
export function PlanDetail({ plan, reload }: { readonly plan: PlanView; readonly reload: () => Promise<void> }) {
  /** 고치는 중인 이슈 목록. 고치지 않았으면 null */
  const [edited, setEdited] = useState<readonly Draft[] | null>(null);
  const [opinion, setOpinion] = useState('');
  const [busy, setBusy] = useState(false);
  const review = plan.state === 'REVIEW';
  const [cls, label] = PLAN_BADGE[plan.state];

  /** 차례로 부르고, 거절되면 거기서 멈춘다. 모두 됐으면 true */
  const run = async (...calls: readonly (() => Promise<ActionResult>)[]): Promise<boolean> => {
    setBusy(true);
    try {
      let last: ActionResult | null = null;
      for (const call of calls) {
        last = await call();
        if (!last.ok) {
          break;
        }
      }
      if (last !== null) {
        toast(last.result, last.ok ? 'ok' : 'err');
      }
      return last?.ok === true;
    } catch (e) {
      toast(`요청 실패: ${errorText(e)}`, 'err');
      return false;
    } finally {
      await reload();
      setBusy(false);
    }
  };
  /** 고친 목록이 있으면 먼저 저장한다 */
  const saveFirst = edited === null ? [] : [() => api.plans.saveIssues(plan.id, { issues: edited })];
  const save = async () => {
    if (await run(...saveFirst)) {
      setEdited(null);
    }
  };
  const approve = async () => {
    if (await run(...saveFirst, () => api.plans.act(plan.id, 'approve'))) {
      setEdited(null);
    }
  };
  const revise = async () => {
    if (await run(...saveFirst, () => api.plans.revise(plan.id, opinion))) {
      setEdited(null);
      setOpinion('');
    }
  };
  const close = () => {
    if (confirm('이 계획을 닫을까요? 등록한 이슈와 진행 중인 작업은 그대로 남습니다.')) {
      void run(() => api.plans.act(plan.id, 'close'));
    }
  };

  return (
    <div className="planv">
      <div className="phead">
        <span className="proj">{plan.project}</span>
        <span className={`badge ${cls}`}>{label}</span>
        <span className="sp" />
        {plan.jobId !== null ? <a href={appUrl(`/research#r=${plan.jobId}`)}>조사 내용 보기</a> : null}
      </div>
      <h1>{plan.title}</h1>
      {plan.goal.trim() !== plan.title ? <p className="goal-text">{plan.goal}</p> : null}
      {plan.note !== null ? (
        <div className={`callout ${plan.state === 'FAILED' ? 'err' : plan.state === 'RUNNING' ? 'info' : 'warn'}`}>
          <span>{plan.note}</span>
        </div>
      ) : null}
      {plan.waiting !== null ? (
        <div className="callout info">
          <span>다음 이슈를 시작하지 않고 기다립니다. {plan.waiting}</span>
        </div>
      ) : null}
      {plan.state === 'DRAFTING' ? (
        <div className="callout info">
          <span>저장소를 조사해 이슈로 나누는 중입니다. 완료되면 알림을 보냅니다.</span>
        </div>
      ) : null}
      {plan.summary !== '' ? <div className="md" dangerouslySetInnerHTML={{ __html: mdCached(plan.summary) }} /> : null}

      {plan.issues.length > 0 || review ? (
        <div className="sec">
          <span>
            이슈
            <span className="n">{(edited ?? plan.issues).length}</span>
          </span>
          {review && edited === null ? (
            <button className="btn sm" type="button" onClick={() => setEdited(plan.issues.map(({ title, body }) => ({ title, body })))}>
              수정
            </button>
          ) : null}
        </div>
      ) : null}
      {review && edited !== null ? (
        <IssueEditor issues={edited} onChange={setEdited} busy={busy} onSave={() => void save()} onCancel={() => setEdited(null)} />
      ) : (
        <IssueRows plan={plan} />
      )}

      {review || plan.state === 'FAILED' ? (
        <div className="revise">
          <textarea
            className="in"
            aria-label="의견"
            rows={2}
            value={opinion}
            placeholder={review ? '바꿀 내용을 입력하면 이슈를 다시 나눕니다' : '추가할 내용이 있으면 입력하세요'}
            onChange={(e) => setOpinion(e.target.value)}
          />
          <button className="btn" type="button" disabled={busy || (review && opinion.trim() === '')} onClick={() => void revise()}>
            {review ? '다시 나누기' : '다시 시도'}
          </button>
        </div>
      ) : null}
      {isOpen(plan.state) ? (
        <div className="actions">
          {review ? (
            <>
              <button className="btn primary" type="button" id="planApprove" disabled={busy} onClick={() => void approve()}>
                승인하고 시작
              </button>
              <span className="hint">이슈를 하나씩 GitHub에 등록하고, PR이 병합되면 다음 이슈를 시작합니다.</span>
            </>
          ) : null}
          {plan.state === 'RUNNING' ? (
            <button className="btn" type="button" disabled={busy} onClick={() => void run(() => api.plans.act(plan.id, 'pause'))}>
              일시정지
            </button>
          ) : null}
          {plan.state === 'PAUSED' ? (
            <>
              <button
                className="btn primary"
                type="button"
                disabled={busy}
                onClick={() => void run(() => api.plans.act(plan.id, 'resume'))}
              >
                이어서 진행
              </button>
              {plan.current !== null ? (
                <button
                  className="btn"
                  type="button"
                  disabled={busy}
                  title={`건너뛸 이슈: ${plan.current}`}
                  onClick={() => {
                    if (confirm(`「${plan.current}」 이슈를 건너뛰고 다음 이슈로 넘어갈까요?`)) {
                      void run(() => api.plans.act(plan.id, 'skip'));
                    }
                  }}
                >
                  이 이슈 건너뛰기
                </button>
              ) : null}
            </>
          ) : null}
          <span className="sp" />
          <button className="btn danger" type="button" disabled={busy} onClick={close}>
            계획 닫기
          </button>
        </div>
      ) : null}
    </div>
  );
}

function IssueRows({ plan }: { readonly plan: PlanView }) {
  return (
    <ol className="issues">
      {plan.issues.map((i, n) => {
        const [cls, label] = issueBadge(i);
        return (
          <li key={i.id}>
            <details>
              <summary>
                <span className="no">{n + 1}</span>
                <span className="ti">{i.title}</span>
                {plan.state === 'REVIEW' || plan.state === 'DRAFTING' ? null : <span className={`badge ${cls}`}>{label}</span>}
              </summary>
              <div className="md" dangerouslySetInnerHTML={{ __html: mdCached(i.body) }} />
            </details>
            {i.number !== null ? (
              <div className="links">
                {i.url !== null ? (
                  <a href={i.url} target="_blank" rel="noopener">
                    GitHub #{i.number}
                  </a>
                ) : null}
                {i.session !== null ? <a href={appUrl(`/agent#s=${i.session.id}`)}>진행 보기</a> : null}
                {i.session?.prUrl != null ? (
                  <a href={i.session.prUrl} target="_blank" rel="noopener">
                    PR
                  </a>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function IssueEditor({
  issues,
  onChange,
  busy,
  onSave,
  onCancel,
}: {
  readonly issues: readonly Draft[];
  readonly onChange: (next: readonly Draft[]) => void;
  readonly busy: boolean;
  readonly onSave: () => void;
  readonly onCancel: () => void;
}) {
  const put = (n: number, part: Partial<Draft>) => onChange(issues.map((x, i) => (i === n ? { ...x, ...part } : x)));
  return (
    <div className="editor">
      {issues.map((x, n) => (
        <div key={n} className="eitem">
          <div className="erow">
            <span className="no">{n + 1}</span>
            <input className="in" aria-label={`이슈 ${n + 1} 제목`} value={x.title} onChange={(e) => put(n, { title: e.target.value })} />
            <button
              className="btn sm"
              type="button"
              title="위로"
              aria-label="위로"
              disabled={n === 0}
              onClick={() => onChange(move(issues, n, -1))}
            >
              ↑
            </button>
            <button
              className="btn sm"
              type="button"
              title="아래로"
              aria-label="아래로"
              disabled={n === issues.length - 1}
              onClick={() => onChange(move(issues, n, 1))}
            >
              ↓
            </button>
            <button className="btn sm danger" type="button" onClick={() => onChange(issues.filter((_, i) => i !== n))}>
              삭제
            </button>
          </div>
          <textarea
            className="in"
            aria-label={`이슈 ${n + 1} 내용`}
            rows={Math.min(12, Math.max(3, x.body.split('\n').length))}
            value={x.body}
            onChange={(e) => put(n, { body: e.target.value })}
          />
        </div>
      ))}
      <div className="actions">
        <button className="btn sm" type="button" onClick={() => onChange([...issues, { title: '', body: '' }])}>
          이슈 추가
        </button>
        <span className="sp" />
        <button className="btn sm" type="button" disabled={busy} onClick={onCancel}>
          취소
        </button>
        <button className="btn sm primary" type="button" disabled={busy} onClick={onSave}>
          저장
        </button>
      </div>
    </div>
  );
}
