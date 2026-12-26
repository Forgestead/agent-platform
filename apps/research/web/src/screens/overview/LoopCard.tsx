import type { HarnessStatusView, LoopView, RoundView } from '@api/harness.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago } from '../../lib/format.ts';
import { canRunOnce, loopBadge } from '../../lib/loop.ts';
import { useResource } from '../../lib/resource.ts';
import { hrefOf } from '../../lib/router.ts';
import { AppLink, LongText } from '../../ui/bits.tsx';
import { Refresh } from '../../ui/icons.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';
import { AuditFold } from './AuditFold.tsx';

/** 자동 진행의 상태. 현황의 카드와 「주장별 현황」(멈춘 주장)이 함께 읽는다. */
export function useLoop(projectId: number) {
  return useResource(`h-loop:${projectId}`, (signal) => api.harness.loop.view(projectId, signal), {
    projectId,
    kinds: ['h-round', 'h-project', 'h-task', 'h-approval', 'h-run', 'setup'],
    match: (m) => m.type === 'job' && m.job.projectId === projectId && m.job.kind === 'H_MANAGER',
    delay: 300,
  });
}

/**
 * 「자동 진행」: 에이전트가 다음 일을 고르고, 하고, 검증하는 흐름을 시작하고 멈춘다. 지금 하는 일과 고른 이유, 다음 할 일,
 * 오늘 쓴 횟수, 쉬는 이유, 최근 결과를 보인다.
 */
export function LoopCard({ projectId, status }: { readonly projectId: number; readonly status: HarnessStatusView | null }) {
  const res = useLoop(projectId);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const v = res.data;
  if (v === null || status === null) {
    return res.error === null ? null : <div className="callout err">자동 진행 상태를 불러오지 못했습니다: {res.error}</div>;
  }
  const act = async (work: () => Promise<LoopView>, done: string) => {
    setBusy(true);
    try {
      const next = await work();
      res.mutate(() => next);
      toast(done, 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  const pause = (stopRuns: boolean) => {
    setAsking(false);
    void act(() => api.harness.loop.pause(projectId, stopRuns), '일시정지했습니다. 새 작업을 시작하지 않습니다.');
  };
  const badge = loopBadge(v);
  return (
    <section className="card lp" aria-labelledby="ov-loop-h">
      <h2 className="card-h" id="ov-loop-h">
        <span className="ic">
          <Refresh size={14} />
        </span>
        자동 진행
        <span className={`badge ${badge.cls}`}>{badge.label}</span>
        <span className="sp" />
        {v.mode === 'OFF' ? null : (
          <span className="lp-used">
            오늘 {v.usedToday}/{v.dailyRounds}회
          </span>
        )}
        {canRunOnce(v) ? (
          <button
            type="button"
            className="btn sm"
            disabled={busy}
            onClick={() => void act(() => api.harness.loop.once(projectId), '한 번 더 진행합니다.')}
          >
            한 번 더 진행
          </button>
        ) : null}
        {v.mode === 'ON' ? (
          <button type="button" className="btn sm" disabled={busy} onClick={() => (v.activeRuns > 0 ? setAsking(true) : pause(false))}>
            일시정지
          </button>
        ) : (
          <button
            type="button"
            className="btn sm primary"
            disabled={busy || !status.enabled}
            onClick={() => void act(() => api.harness.loop.start(projectId), '자동 진행을 시작했습니다.')}
          >
            {v.mode === 'OFF' ? '시작' : '재개'}
          </button>
        )}
      </h2>
      {status.enabled ? null : (
        <p className="tm-note">
          {status.reason} {status.governance ? null : <AppLink href={hrefOf('start')}>연구 방향 정하기</AppLink>}
        </p>
      )}
      {status.enabled && v.mode === 'OFF' ? (
        <p className="tm-note">
          시작하면 에이전트가 다음 할 일을 골라 진행하고, 다른 에이전트가 결과를 검증합니다. 핵심 주장, 판정 기준, 범위를 바꾸는 일처럼
          중요한 결정만 여기에서 확인을 요청합니다. 하루 {v.dailyRounds}회까지 진행합니다.
        </p>
      ) : null}
      {v.mode === 'PAUSED' ? <p className="tm-note">새 작업을 시작하지 않습니다. 재개하면 멈춘 곳부터 이어서 진행합니다.</p> : null}
      {v.current === null ? null : <Current r={v.current} />}
      {v.hold === null ? null : <p className="tm-note">{v.hold.text}</p>}
      {v.next.length === 0 ? null : (
        <div className="lp-next">
          <b>그다음 할 일</b>
          <ul>
            {v.next.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}
      {v.recent.length === 0 ? null : (
        <details className="fold">
          <summary>최근 결과 {v.recent.length}건</summary>
          <ul className="fold-body lp-recent">
            {v.recent.map((r) => (
              <li key={r.id}>
                <RoundTasks r={r} />
                <span className="muted">
                  {r.outcomeLabel}, {ago(r.endedAt ?? r.startedAt)}
                </span>
                {r.reason === '' ? null : <LongText text={r.reason} lines={2} className="tm-note" />}
              </li>
            ))}
          </ul>
        </details>
      )}
      {status.enabled && v.mode !== 'OFF' ? <AuditFold projectId={projectId} /> : null}
      <Modal
        open={asking}
        onClose={() => setAsking(false)}
        title="자동 진행 일시정지"
        footer={
          <>
            <button type="button" className="btn danger" onClick={() => pause(true)}>
              실험도 중단
            </button>
            <button type="button" className="btn primary" data-autofocus onClick={() => pause(false)}>
              실험은 끝까지 실행
            </button>
          </>
        }
      >
        <p>
          실행 중인 실험이 {v.activeRuns}개 있습니다. 끝까지 실행하면 결과는 저장되고, 재개한 뒤에 분석합니다. 중단하면 그 실험은 처음부터
          다시 실행해야 합니다.
        </p>
      </Modal>
    </section>
  );
}

/** 지금 하는 일과 고른 이유. 고르는 중이면 그 말만 보인다. */
function Current({ r }: { readonly r: RoundView }) {
  if (r.state === 'CHOOSING') {
    return (
      <div className="a-wait" role="status">
        <span className="spin" aria-hidden="true" /> 다음 할 일을 정하는 중
      </div>
    );
  }
  return (
    <div className="lp-now">
      <RoundTasks r={r} />
      {r.reason === '' ? null : <LongText text={r.reason} lines={3} className="tm-note" />}
    </div>
  );
}

function RoundTasks({ r }: { readonly r: RoundView }) {
  return (
    <>
      {r.tasks.map((t) => (
        <AppLink key={t.id} href={`/?task=${t.id}`} className="tm-task-t">
          {t.title}
        </AppLink>
      ))}
    </>
  );
}
