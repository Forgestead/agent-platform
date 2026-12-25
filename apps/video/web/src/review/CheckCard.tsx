import { CHECK_VERDICT_LABELS, type CheckFinding, type CheckView } from '@api/check.ts';
import { useState } from 'react';

import { checkBadge } from '../lib/check.ts';
import { drawer } from '../shell/drawer-store.ts';
import { toastError } from '../ui/toast.tsx';

export interface CheckActions {
  /** 검증을 시작한다. 할 수 없으면 null. */
  readonly start: (() => Promise<unknown>) | null;
  /** 고른 지적(차례 번호)을 반영해 다시 만든다. 할 수 없으면 null. */
  readonly fix: ((picked: readonly number[]) => Promise<unknown>) | null;
}

/**
 * 내용 검증의 결과: 대본을 쓴 에이전트와 다른 에이전트가 노트, 자료와 대조한 것. 지적은 골라서 반영할 수 있다(검증이 틀렸을
 * 수도 있다). 대본 화면과 영상 카드가 함께 쓴다.
 */
export function CheckBody({
  check,
  nameOf,
  actions,
}: {
  readonly check: CheckView | null;
  /** 구성이나 장면의 이름. */
  readonly nameOf: (item: string) => string;
  readonly actions: CheckActions;
}) {
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const badge = checkBadge(check);
  const findings = check?.findings ?? [];
  const picked = findings.map((_, i) => i).filter((i) => !skipped.has(i));
  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const toggle = (i: number) =>
    setSkipped((before) => {
      const next = new Set(before);
      if (!next.delete(i)) {
        next.add(i);
      }
      return next;
    });
  return (
    <div className="chk">
      <div className="row chk-head">
        <b>내용 검증</b>
        <span className={`badge ${badge.cls}`}>{badge.label}</span>
        <span className="hint chk-sum">
          {check === null
            ? '대본을 쓴 에이전트와 다른 에이전트가 노트, 자료와 대조합니다.'
            : check.status === 'FAILED'
              ? check.error
              : (check.summary ?? '노트, 자료와 대조하고 있습니다.')}
        </span>
        <span className="sp" />
        {check?.status === 'RUNNING' && check.jobId !== null && (
          <button type="button" className="btn sm" onClick={() => drawer.open(check.jobId!)}>
            활동 보기
          </button>
        )}
        {check?.status !== 'RUNNING' && actions.start !== null && (
          <button type="button" className="btn sm" disabled={busy} onClick={() => void act(actions.start!)}>
            {check === null ? '검증하기' : '다시 검증'}
          </button>
        )}
      </div>
      {findings.length > 0 && (
        <ul className="chk-list">
          {findings.map((f, i) => (
            <li key={i}>
              {actions.fix !== null && (
                <input
                  type="checkbox"
                  checked={!skipped.has(i)}
                  onChange={() => toggle(i)}
                  aria-label={`반영할 지적: ${nameOf(f.item)} ${CHECK_VERDICT_LABELS[f.verdict]}`}
                />
              )}
              <Finding f={f} name={nameOf(f.item)} />
            </li>
          ))}
        </ul>
      )}
      {findings.length > 0 && actions.fix !== null && (
        <div className="row chk-fix">
          <span className="hint">검증이 틀렸다고 보는 지적은 선택을 해제하세요.</span>
          <span className="sp" />
          <button
            type="button"
            className="btn sm primary"
            disabled={busy || picked.length === 0}
            onClick={() => void act(() => actions.fix!(picked))}
          >
            지적 {picked.length}개 반영해 다시 만들기
          </button>
        </div>
      )}
      {check !== null && check.fixed.length > 0 && (
        <details>
          <summary>이미 반영한 지적 {check.fixed.length}개</summary>
          <ul className="chk-list">
            {check.fixed.map((f, i) => (
              <li key={i}>
                <Finding f={f} name={nameOf(f.item)} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Finding({ f, name }: { readonly f: CheckFinding; readonly name: string }) {
  return (
    <div className="chk-item">
      <div>
        <span className={`badge ${f.verdict === 'CONFLICT' ? 'err' : 'wait'}`}>{CHECK_VERDICT_LABELS[f.verdict]}</span> <b>{name}</b>{' '}
        <q>{f.quote}</q>
      </div>
      <div>{f.reason}</div>
      <div className="hint">대조한 곳: {f.source}</div>
      <div>제안: {f.suggestion}</div>
    </div>
  );
}
