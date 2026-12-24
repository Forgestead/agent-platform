import type { RunView } from '@api/harness.ts';
import type { ExperimentView } from '@api/views.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import type { ReactNode } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useFlash } from '../../lib/flash.ts';
import { ago, fullTime, metricValue, pad3, span, stripKind } from '../../lib/format.ts';
import type { Resource } from '../../lib/resource.ts';
import { useNow } from '../../lib/resource.ts';
import { hrefOf, onLink } from '../../lib/router.ts';
import { app, useActiveOf } from '../../lib/store.ts';
import { Empty, ExperimentBadge, Skeleton, VerdictBadge } from '../../ui/bits.tsx';
import { Flask, Plus, Stop } from '../../ui/icons.tsx';
import { ByChip, CheckBadge } from '../../ui/team.tsx';
import { toast } from '../../ui/toast.tsx';
import { experimentRows, mineNote, runBadge, type Who } from './rows.ts';
import { progressText } from './series.ts';

/**
 * 실험 목록: 직접 실행한 실험(번호, 가설 판정, 주요 지표)과 에이전트의 실험(진행, 검증 표시)을 최근 것부터 한 줄기로.
 * 누가 실행했는지는 칩으로, 검증을 거쳤는지는 배지로 구분한다. 세우는 중인 계획(EXP_PLAN)은 맨 앞에 보인다.
 */
export function ExperimentList({
  projectId,
  exps,
  runs,
  who,
  picked,
  onNew,
}: {
  readonly projectId: number;
  readonly exps: Resource<ExperimentView[]>;
  readonly runs: Resource<RunView[]>;
  readonly who: Who;
  /** 고른 줄의 열쇠(`e5`, `r2`). */
  readonly picked: string | null;
  readonly onNew: () => void;
}) {
  const plans = useActiveOf(projectId, ['EXP_PLAN']);
  const planning = who === 'team' ? [] : plans;
  const abort = async (id: number) => {
    try {
      await api.jobs.abort(id);
      void app.loadActive();
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };

  const error = exps.error ?? runs.error;
  if (error !== null && (exps.data === null || runs.data === null)) {
    return <div className="callout err">실험 목록을 불러오지 못했습니다: {error}</div>;
  }
  if (exps.data === null || runs.data === null) {
    return (
      <div className="card">
        <Skeleton lines={4} />
      </div>
    );
  }
  const rows = experimentRows(exps.data, runs.data, who);
  if (rows.length === 0 && planning.length === 0) {
    return (
      <div className="card">
        {who === 'team' ? (
          <Empty icon={<Flask size={22} />} title="에이전트가 실행한 실험이 없습니다">
            <p>자동 진행을 시작하거나 대화에서 실험을 요청하면 진행과 검증 결과가 여기에 표시됩니다.</p>
          </Empty>
        ) : (
          <Empty icon={<Flask size={22} />} title="아직 실험이 없습니다">
            <p>
              「새 실험」에 확인하고 싶은 아이디어를 적으면 Claude가 계획을 세웁니다. 승인하면 실행하고 지표, 그림, 결론을 기록합니다.
              파일은 연구 폴더의 <code>experiments/001-이름/</code>에 남습니다.
            </p>
            <button type="button" className="btn primary" onClick={onNew}>
              <Plus size={14} /> 새 실험
            </button>
          </Empty>
        )}
      </div>
    );
  }
  return (
    <ul className="exp-rows" aria-label="실험 목록">
      {planning.map((j) => (
        <li key={`job-${j.id}`} className="exp-card planning" role="status">
          <div className="ec-top">
            <span className="badge run">
              <span className="spin" aria-hidden="true" /> {j.status === 'RUNNING' ? '계획 세우는 중' : '계획 대기 중'}
            </span>
            <span className="sp" />
            <button type="button" className="btn xs danger" onClick={() => void abort(j.id)} aria-label="계획 작업 중단">
              <Stop size={10} /> 중단
            </button>
          </div>
          <div className="ec-title">{stripKind(j.title, '실험 계획')}</div>
        </li>
      ))}
      {rows.map((r) => (
        <li key={r.key}>
          {r.type === 'mine' ? <MineRow e={r.e} who={who} on={picked === r.key} /> : <TeamRow r={r.run} who={who} on={picked === r.key} />}
        </li>
      ))}
    </ul>
  );
}

function Row({
  href,
  on,
  className = '',
  children,
}: {
  readonly href: string;
  readonly on: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <a className={`exp-card ${className}${on ? ' on' : ''}`} href={appUrl(href)} onClick={onLink} aria-current={on ? 'true' : undefined}>
      {children}
    </a>
  );
}

function MineRow({ e, who, on }: { readonly e: ExperimentView; readonly who: Who; readonly on: boolean }) {
  const flashOn = useFlash([`experiment:${e.id}`]);
  const now = useNow(1000, e.status === 'RUNNING');
  const main = e.metrics[0];
  const took = e.startedAt === null ? '' : span(e.startedAt, e.finishedAt, now);
  return (
    <Row
      href={hrefOf('experiments', { id: e.id, who: who === 'all' ? null : who })}
      on={on}
      className={`st-${e.status.toLowerCase()}${flashOn ? ' flash' : ''}`}
    >
      <div className="ec-top">
        <span className="ec-title">
          <span className="ec-no mono">{pad3(e.no)}</span> {e.title}
        </span>
        <span className="sp" />
        {e.check === null ? <ExperimentBadge status={e.status} /> : <CheckBadge {...e.check} spin />}
      </div>
      <div className="ec-foot">
        <ByChip team={false} />
        <span>{mineNote(e)}</span>
        <span className="sp" />
        <span className="muted" title={fullTime(e.createdAt)}>
          {e.status === 'RUNNING' ? `${took}째` : ago(e.startedAt ?? e.createdAt)}
        </span>
      </div>
      {main === undefined && e.verdict === null ? null : (
        <div className="ec-foot">
          {e.verdict === null ? null : <VerdictBadge verdict={e.verdict} by={e.verdictBy} />}
          {main === undefined ? null : (
            <span className="ec-metric">
              <span className="muted">{main.name}</span> <b>{metricValue(main.value)}</b>
              {main.unit === null ? null : <span className="muted"> {main.unit}</span>}
              {e.metrics.length > 1 ? <span className="muted"> 외 {e.metrics.length - 1}개</span> : null}
            </span>
          )}
        </div>
      )}
    </Row>
  );
}

function TeamRow({ r, who, on }: { readonly r: RunView; readonly who: Who; readonly on: boolean }) {
  const badge = runBadge(r);
  return (
    <Row href={hrefOf('experiments', { run: r.id, who: who === 'all' ? null : who })} on={on}>
      <div className="ec-top">
        <span className="ec-title">{r.taskTitle ?? r.profile}</span>
        <span className="sp" />
        <CheckBadge {...badge} spin={r.check === null} />
      </div>
      <div className="ec-foot">
        <ByChip team />
        <span>{r.taskTitle === null ? progressText(r) : `${r.profile}, ${progressText(r)}`}</span>
        {r.disturbances.length === 0 ? null : <span className="tm-claim-w">측정 중 방해 {r.disturbances.length}번</span>}
        <span className="sp" />
        <span className="muted" title={fullTime(r.startedAt)}>
          {ago(r.endedAt ?? r.startedAt)}
        </span>
      </div>
    </Row>
  );
}
