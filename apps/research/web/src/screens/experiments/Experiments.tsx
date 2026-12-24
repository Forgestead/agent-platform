import type { ReactNode } from 'react';

import { MetricPanel } from '../../charts/MetricPanel.tsx';
import { api } from '../../lib/api.ts';
import { useFlash } from '../../lib/flash.ts';
import { useResource } from '../../lib/resource.ts';
import { navigate, queryId, setQuery, useRoute } from '../../lib/router.ts';
import { useApp } from '../../lib/store.ts';
import { Skeleton } from '../../ui/bits.tsx';
import { Chart, Plus, Warn } from '../../ui/icons.tsx';
import { ExperimentDetail } from './ExperimentDetail.tsx';
import { ExperimentList } from './ExperimentList.tsx';
import { NewExperiment } from './NewExperiment.tsx';
import { newExperimentOf } from './next-idea.ts';
import { type Who, WHO_LABELS } from './rows.ts';
import { TeamRun } from './TeamRun.tsx';

const WHO = Object.keys(WHO_LABELS) as Who[];

/**
 * ③ 실험: 왼쪽은 직접 실행한 실험과 에이전트의 실험을 섞은 목록, 오른쪽은 고른 실험의 상세(`/experiments?id=5`,
 * 에이전트의 실험은 `?run=2`). 고른 것이 없으면 지표 비교 차트를 보인다. 좁은 창에서는 목록과 상세 중 하나만 보인다.
 * 새 실험 창은 주소로 열린다(`/experiments?new=1`, 미리 채울 내용은 `idea`).
 */
export function Experiments({ projectId }: { readonly projectId: number }) {
  const route = useRoute();
  const here = route.tab === 'experiments';
  const id = here ? queryId(route.query, 'id') : null;
  const runId = here && id === null ? queryId(route.query, 'run') : null;
  const raw = here ? route.query.get('who') : null;
  const who = WHO.find((w) => w === raw) ?? 'all';
  const fresh = newExperimentOf(route.tab, route.query);
  const list = useResource(`exps:${projectId}`, (signal) => api.experiments.list(projectId, signal), {
    projectId,
    kinds: ['experiment'],
    jobKinds: ['EXP_PLAN', 'EXP_RUN'],
  });
  // 실행 기록이 바뀌면(서버가 진행을 5초마다 재서 알린다) 다시 읽는다. 검증 표시는 작업 상태를 따르므로 작업도 본다
  const runs = useResource(`h-runs:${projectId}`, (signal) => api.harness.runs(projectId, signal), {
    projectId,
    kinds: ['h-run', 'h-task'],
  });
  const blocked = useApp((s) => s.system?.expRunBlocked ?? null);
  const chartFlash = useFlash(['experiment']);
  // 창은 주소로 여닫는다(뒤로 가기 기록은 남기지 않는다). 상세를 보다가 눌러도 열리게 고른 실험은 뺀다
  const openNew = () => setQuery({ id: null, run: null, new: 1, idea: null });
  const closeNew = () => setQuery({ new: null, idea: null });

  const exps = list.data ?? [];
  const run = runs.data?.find((r) => r.id === runId);
  let detail: ReactNode = null;
  if (id !== null) {
    detail = <ExperimentDetail key={id} projectId={projectId} id={id} />;
  } else if (run !== undefined) {
    detail = <TeamRun key={run.id} projectId={projectId} run={run} />;
  } else if (runId !== null) {
    detail = (
      <div className="card">
        {runs.error !== null ? (
          <div className="callout err">실험을 불러오지 못했습니다: {runs.error}</div>
        ) : runs.data === null ? (
          <Skeleton lines={6} />
        ) : (
          <div className="hint">이 실험을 찾을 수 없습니다. 목록에서 다른 실험을 선택해 주세요.</div>
        )}
      </div>
    );
  }

  return (
    <div className="wrap exps">
      <div className="screen-h">
        <h1>실험</h1>
        <div className="seg sm" role="group" aria-label="누가 실행한 실험인지">
          {WHO.map((w) => (
            <button key={w} type="button" aria-pressed={who === w} onClick={() => setQuery({ who: w === 'all' ? null : w })}>
              {WHO_LABELS[w]}
            </button>
          ))}
        </div>
        <span className="sp" />
        <button type="button" className="btn primary" onClick={openNew}>
          <Plus size={14} /> 새 실험
        </button>
      </div>

      {blocked === null ? null : (
        <div className="callout warn" role="note">
          <span className="ic">
            <Warn />
          </span>
          <span>
            <b>이 PC에서는 실험을 직접 실행할 수 없습니다.</b> {blocked} 계획 세우기와 피드백은 됩니다.
          </span>
        </div>
      )}

      <div className={`exps-md${detail === null ? '' : ' picked'}`}>
        <div className="exps-l">
          <ExperimentList
            projectId={projectId}
            exps={list}
            runs={runs}
            who={who}
            picked={id !== null ? `e${id}` : runId !== null ? `r${runId}` : null}
            onNew={openNew}
          />
        </div>
        <div className="exps-d">
          {detail ?? (
            <section className={`card${chartFlash ? ' flash' : ''}`} aria-labelledby="exp-chart-h">
              <h2 className="card-h" id="exp-chart-h">
                <span className="ic">
                  <Chart size={14} />
                </span>
                지표 비교
                <span className="sub">직접 실행한 실험</span>
              </h2>
              <MetricPanel projectId={projectId} experiments={exps} onPick={(n) => navigate(`/experiments?id=${n}`)} />
            </section>
          )}
        </div>
      </div>
      <NewExperiment projectId={projectId} open={fresh.open} idea={fresh.idea} onClose={closeNew} />
    </div>
  );
}
