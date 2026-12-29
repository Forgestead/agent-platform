import type { IssueSessionView, PrReviewView, RunningInfo } from '@api/agent.ts';
import type { IssueEventView } from '@api/common.ts';
import { type CSSProperties, useMemo } from 'react';

import { useNow } from '../../lib/awake.tsx';
import { isActive, phasesView, riderOnPhases, riderView, stepsView, type StepView } from './view.ts';

/** 단계 막대에 쓰는 스테퍼의 계산(진행 중이면 5초마다 머문 시간을 다시 센다) */
export function useSteps(s: IssueSessionView, events: readonly IssueEventView[], reviews: readonly PrReviewView[]) {
  const now = useNow(5000, isActive(s.state));
  // 시계는 5초마다만 고친다 — 상태 이벤트가 막 왔으면 그 시각이 시계보다 늦어 새 단계의 시간이 비거나 줄어 보이므로 지금 시각으로 센다
  return useMemo(() => stepsView(s, events, Math.max(now, Date.now()), reviews), [s, events, now, reviews]);
}

/** 단계 막대: 설계, 개발, 검증, 병합. 지금 단계 위에 모델 아바타가 선다. */
export function Flow({
  s,
  events,
  running,
  steps,
  merges,
}: {
  readonly s: IssueSessionView;
  readonly events: readonly IssueEventView[];
  readonly running: RunningInfo | null;
  readonly steps: readonly StepView[];
  /** 병합까지 가는 세션인가(아니면 PR 을 올리고 끝난다) */
  readonly merges: boolean;
}) {
  return (
    <section className="flow" aria-label="진행 단계">
      <ol className="phases" id="phases">
        {phasesView(s.state, steps, merges).map((p) => (
          <li key={p.k} className={`ph ${p.cls}`} data-k={p.k} aria-current={p.cls.startsWith('cur') ? 'step' : undefined}>
            <span className="nm">{p.n}</span>
            <span className="nt">{p.note}</span>
          </li>
        ))}
      </ol>
      <Rider s={s} events={events} running={running} steps={steps} />
    </section>
  );
}

/** 자세한 단계(「실행 정보」): 칸마다 머문 시간, 쓴 모델, 회차 */
export function Steps({ steps, progress }: { readonly steps: readonly StepView[]; readonly progress: number }) {
  return (
    <div className="stepbox">
      {/* 칸 수는 세션마다(PR 뒤 자동화 세션은 열 칸) — CSS 가 --n 으로 나눈다 */}
      <div className="steps" id="steps" style={{ '--n': steps.length } as CSSProperties}>
        <div className="bar" style={{ width: `calc((100% - 100% / ${steps.length}) * ${progress})` }} />
        {steps.map((x) => (
          <div key={x.k} className={`stp ${x.cls}`} title={x.title ?? undefined}>
            <div className="node">{x.mark}</div>
            <div className="nm">{x.n}</div>
            <div className="du">{x.du}</div>
            {/* 「n회차」(CI 칸 = 자동 PR 수정, 리뷰 칸 = 리뷰) */}
            {x.round !== '' ? <div className="rnd">{x.round}</div> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/** 단계 막대 위의 모델 아바타(실행 중이면 1초마다 위치·걸린 시간을 다시 센다) */
function Rider({
  s,
  events,
  running,
  steps,
}: {
  readonly s: IssueSessionView;
  readonly events: readonly IssueEventView[];
  readonly running: RunningInfo | null;
  readonly steps: readonly StepView[];
}) {
  const now = useNow(1000, running !== null);
  const v = riderView(s, running, events, now);
  if (v === null) {
    return null;
  }
  return (
    <div className={`rider ${v.mode} m-${v.model}`} id="rider" title={v.title} style={{ left: riderOnPhases(v, steps) }}>
      <div className="tag">
        <span>{v.info}</span>
        <span className="el" style={{ marginLeft: 4 }}>
          {v.elapsed}
        </span>
      </div>
      <Avatar />
    </div>
  );
}

/** Claude Code 터미널의 네모 픽셀 캐릭터(색은 모델별 — 바깥의 m-<모델>). 대기 중엔 눈을 감고 z 를 띄운다. */
function Avatar() {
  return (
    <svg viewBox="0 0 44 44" aria-hidden="true" shapeRendering="crispEdges">
      <rect x="10" y="4" width="24" height="4" fill="currentColor" />
      <rect x="8" y="8" width="28" height="24" fill="currentColor" />
      <rect x="10" y="32" width="24" height="4" fill="currentColor" />
      <rect x="4" y="16" width="4" height="10" fill="currentColor" />
      <rect x="36" y="16" width="4" height="10" fill="currentColor" />
      <rect x="12" y="36" width="7" height="6" fill="currentColor" />
      <rect x="25" y="36" width="7" height="6" fill="currentColor" />
      <rect x="8" y="8" width="28" height="6" fill="#fff" opacity=".12" />
      <g className="eye-open">
        <rect x="15" y="14" width="5" height="9" fill="#1b1b1f" />
        <rect x="24" y="14" width="5" height="9" fill="#1b1b1f" />
        <rect x="16" y="15" width="2" height="2" fill="#fff" opacity=".85" />
        <rect x="25" y="15" width="2" height="2" fill="#fff" opacity=".85" />
      </g>
      <g className="eye-closed">
        <rect x="15" y="20" width="5" height="2" fill="#1b1b1f" />
        <rect x="24" y="20" width="5" height="2" fill="#1b1b1f" />
      </g>
      <text className="zz" x="36" y="10" fill="currentColor">
        z
      </text>
    </svg>
  );
}
