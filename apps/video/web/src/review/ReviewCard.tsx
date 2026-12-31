import { fixable, REVIEW_KIND_LABELS, type ReviewFinding, type ReviewView, reviewWaits } from '@api/review.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { reviewBadge } from '../lib/check.ts';
import { drawer } from '../shell/drawer-store.ts';
import { toastError } from '../ui/toast.tsx';

export interface ReviewActions {
  readonly start: () => Promise<unknown>;
  readonly fix: (picked: readonly number[]) => Promise<unknown>;
  readonly accept: () => Promise<unknown>;
}

/**
 * 영상 검증의 결과: 화면을 짠 에이전트와 다른 에이전트가 정지 화면을 본 것과, 프로그램이 잰 소리. 남은 지적은 골라서 반영하거나
 * 그대로 둔다.
 */
export function ReviewBody({
  review,
  nameOf,
  actions,
}: {
  readonly review: ReviewView | null;
  /** 장면의 이름. */
  readonly nameOf: (scene: string) => string;
  /** 작업이 돌고 있어 누를 수 없으면 null. */
  readonly actions: ReviewActions | null;
}) {
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const badge = reviewBadge(review);
  const findings = review?.findings ?? [];
  const open = actions !== null && review?.status === 'FOUND';
  const picked = findings.flatMap((f, i) => (fixable(f) && !skipped.has(i) ? [i] : []));
  const where = (f: ReviewFinding) =>
    f.scene === null ? '영상 전체' : `${nameOf(f.scene)}${f.beat === null ? '' : ` ${f.beat}번째 문장`}`;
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
        <b>영상 검증</b>
        <span className={`badge ${badge.cls}`}>{badge.label}</span>
        <span className="hint chk-sum">
          {review === null
            ? '영상을 만들기 전에 다른 에이전트가 장면마다 정지 화면을 확인합니다.'
            : (review.error ?? review.summary ?? '정지 화면을 확인하고 있습니다.')}
        </span>
        <span className="sp" />
        {review?.status === 'RUNNING' && review.jobId !== null && (
          <button type="button" className="btn sm" onClick={() => drawer.open(review.jobId!)}>
            활동 보기
          </button>
        )}
        {actions !== null && review?.status !== 'RUNNING' && (
          <button type="button" className="btn sm" disabled={busy} onClick={() => void act(actions.start)}>
            {review === null ? '검증하기' : '다시 검증'}
          </button>
        )}
      </div>
      {findings.length > 0 && (
        <ul className="chk-list">
          {findings.map((f, i) => (
            <li key={i}>
              {open && fixable(f) && (
                <input
                  type="checkbox"
                  checked={!skipped.has(i)}
                  onChange={() => toggle(i)}
                  aria-label={`반영할 지적: ${where(f)} ${REVIEW_KIND_LABELS[f.kind]}`}
                />
              )}
              <Finding f={f} where={where(f)} />
            </li>
          ))}
        </ul>
      )}
      {actions !== null && review !== null && reviewWaits(review.status) && (
        <div className="row chk-fix">
          <span className="hint">그대로 두어도 되는 지적은 선택을 해제하세요.</span>
          <span className="sp" />
          <button type="button" className="btn sm" disabled={busy} onClick={() => void act(actions.accept)}>
            그대로 두기
          </button>
          {open && findings.some(fixable) && (
            <button
              type="button"
              className="btn sm primary"
              disabled={busy || picked.length === 0}
              onClick={() => void act(() => actions.fix(picked))}
            >
              지적 {picked.length}개 반영해 다시 만들기
            </button>
          )}
        </div>
      )}
      {review !== null && review.opinions.length > 0 && (
        <details>
          <summary>참고 의견 {review.opinions.length}개</summary>
          <ul className="chk-list">
            {review.opinions.map((o, i) => (
              <li key={i}>
                <div className="chk-item">
                  {o.scene !== null && <b>{nameOf(o.scene)}: </b>}
                  {o.text}
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
      {review !== null && review.fixed.length > 0 && (
        <details>
          <summary>이미 반영한 지적 {review.fixed.length}개</summary>
          <ul className="chk-list">
            {review.fixed.map((f, i) => (
              <li key={i}>
                <Finding f={f} where={where(f)} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Finding({ f, where }: { readonly f: ReviewFinding; readonly where: string }) {
  return (
    <div className="chk-item">
      <div>
        <span className="badge wait">{REVIEW_KIND_LABELS[f.kind]}</span> <b>{where}</b>
      </div>
      <div>{f.reason}</div>
      <div>제안: {f.suggestion}</div>
      {f.still !== null && (
        <a href={appUrl(f.still)} target="_blank" rel="noreferrer">
          <img className="chk-still" src={appUrl(f.still)} alt={`${where}의 정지 화면`} loading="lazy" />
        </a>
      )}
    </div>
  );
}
