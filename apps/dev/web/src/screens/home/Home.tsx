import './home.css';

import type { AgentOverview } from '@api/agent.ts';
import type { SystemStatus } from '@api/common.ts';
import type { ResearchOverview, RoutineList, WorkspaceOverview, WorkspaceThreadRow } from '@api/lists.ts';
import type { PlanList } from '@api/plan.ts';
import type { PlatformInfo } from '@api/platform.ts';
import type { UsageSummary } from '@api/usage.ts';
import type { WatchOverview } from '@api/watch.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { useEvery } from '../../lib/awake.tsx';
import { ago, fmt, kfmt } from '../../lib/format.ts';
import type { ScreenProps } from '../../shell/screen-views.tsx';
import { Arrow, Branch, ListTree, Pulse, Search, Terminal, Warn } from '../../ui/icons.tsx';
import { isUsageSummary } from '../../ui/views.ts';
import { isOpen, PLAN_BADGE, progressLine } from '../agent/view-plan.ts';
import { IssueCard } from './IssueCard.tsx';
import { alerts, type HomeData, kpis, shortEntry, workspacesOf } from './view.ts';
import { deployFailed } from './watch-view.ts';
import { WatchCard } from './WatchCard.tsx';

/**
 * 홈 화면: 전체 현황 — 숫자 칸(KPI) · 첫 실행 길잡이 · 주의할 것 · 계획 · 이슈 · 배포와 점검 · 조사(+루틴) · 작업 공간 · 연동 상태 · Claude 사용량.
 * 에이전트 개요는 10초, 나머지는 20초마다(가려지면 쉰다). 받지 못한 응답은 그 칸만 비운다.
 */
const P_BADGE: Readonly<Record<string, readonly [string, string]>> = { ok: ['ok', '정상'], warn: ['wait', '주의'], down: ['err', '실패'] };
const R_KOR: Readonly<Record<string, string>> = { NEW: '대기열', RUNNING: '조사 중', DONE: '완료', FAILED: '실패', ABORTED: '중단' };
const W_KOR: Readonly<Record<string, string>> = { NEW: '대기', RUNNING: '작업 중', DONE: '완료', FAILED: '실패', ABORTED: '중단' };
const R_CLS: Readonly<Record<string, string>> = { NEW: 'wait', RUNNING: 'run', DONE: 'ok', FAILED: 'err', ABORTED: 'err' };
const R_VERIFY: Readonly<Record<string, string>> = { PASS: '검증 통과', FIXED: '검증 후 수정', FAIL: '검증 실패', SKIPPED: '검증 생략' };
const SRC_KO: Readonly<Record<string, string>> = {
  agent: '이슈',
  research: '조사',
  chat: '채팅',
  ops: '운영 질의',
  maintain: '플랫폼 관리',
  workspace: '작업 공간',
};

/** 실패하면 null(그 칸만 비운다). */
const quiet = async <T,>(call: () => Promise<T>): Promise<T | null> => {
  try {
    return await call();
  } catch {
    return null;
  }
};

interface Rest {
  readonly plans: PlanList | null;
  readonly watch: WatchOverview | null;
  readonly research: ResearchOverview | null;
  readonly usage: UsageSummary | null;
  readonly platform: PlatformInfo | null;
  readonly routines: RoutineList | null;
  readonly workspaces: WorkspaceOverview | null;
  readonly recent: readonly WorkspaceThreadRow[] | null;
}

export function Home(_props: ScreenProps) {
  const [ov, setOv] = useState<AgentOverview | null>(null);
  const [rest, setRest] = useState<Rest | null>(null);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const loadOverview = async () => {
    const d = await quiet(() => api.agentOverview(40));
    if (d !== null) {
      setOv(d);
    }
  };
  const loadRest = async () => {
    const [plans, watch, research, usage, platform, routines, workspaces, recent, st] = await Promise.all([
      quiet(() => api.plans.list()),
      quiet(() => api.watch.get()),
      quiet(() => api.research.overview(30)),
      quiet<unknown>(() => api.usage()),
      quiet(() => api.platform()),
      quiet(() => api.routines.list()),
      quiet(() => api.workspaces()),
      quiet(() => api.workspacesRecent(6)),
      quiet(() => api.status()),
    ]);
    setRest({ plans, watch, research, usage: isUsageSummary(usage) ? usage : null, platform, routines, workspaces, recent });
    if (st !== null) {
      setStatus(st);
    }
  };
  useEvery(loadOverview, 10_000);
  useEvery(loadRest, 20_000);

  const data: HomeData = {
    overview: ov,
    research: rest?.research ?? null,
    usage: rest?.usage ?? null,
    platform: rest?.platform ?? null,
    workspaces: rest?.workspaces ?? null,
  };
  const setup = status?.setup ?? [];
  return (
    <div className="wrap scr-home">
      <section className="stats hero" id="kpis">
        {rest === null
          ? [0, 1, 2, 3].map((i) => <div key={i} className="skel" />)
          : kpis(data).map((k) => {
              const inner = (
                <>
                  <div className="l">{k.label}</div>
                  <div className="v">
                    {k.value}
                    {k.small ? <small>{k.small}</small> : null}
                  </div>
                  {k.sub ? (
                    <div className="sub" title={k.sub}>
                      {k.sub}
                    </div>
                  ) : null}
                </>
              );
              return k.href ? (
                <a key={k.label} className={`stat ${k.hot ? 'hot' : ''}`} href={appUrl(k.href)}>
                  {inner}
                </a>
              ) : (
                <div key={k.label} className={`stat ${k.hot ? 'hot' : ''}`}>
                  {inner}
                </div>
              );
            })}
      </section>
      {setup.length ? (
        <div className="setup" id="setupBanner">
          <Warn />
          <span>
            아직 설정하지 않은 항목이 있습니다: <b>{setup.join(' · ')}</b>
          </span>
          <a className="btn sm" href={appUrl('/settings#s=github')}>
            GitHub 연결하기
          </a>
        </div>
      ) : null}
      <div id="alerts">
        {rest === null
          ? null
          : alerts(data).map((a, i) => (
              <div key={i} className={`callout ${a.kind}`}>
                <span className="ic">
                  <Warn />
                </span>
                <span>
                  <b>{a.title}</b>
                  {a.text}
                </span>
                {a.href ? (
                  <a href={appUrl(a.href)}>
                    {a.action} <Arrow />
                  </a>
                ) : null}
              </div>
            ))}
      </div>
      <div className="grid home">
        <div className="col">
          <PlanCard rest={rest} />
          <IssueCard ov={ov} reload={() => void loadOverview()} />
          <WatchCard watch={rest?.watch ?? null} reload={loadRest} />
          <ResearchCard rest={rest} />
          <WorkspaceCard rest={rest} data={data} />
        </div>
        <div className="col">
          <PortsCard rest={rest} />
          <UsageCard rest={rest} />
        </div>
      </div>
    </div>
  );
}

function PlanCard({ rest }: { readonly rest: Rest | null }) {
  const plans = (rest?.plans?.plans ?? []).filter((p) => isOpen(p.state));
  return (
    <section className="card" id="homePlanCard">
      <h2>
        <span className="ic">
          <ListTree size={14} />
        </span>
        계획
        <span className="sp" />
        <a className="more" href={appUrl('/agent')}>
          작업으로 가기 <Arrow />
        </a>
      </h2>
      {rest === null ? (
        <div className="skel" style={{ margin: '6px 0' }} />
      ) : plans.length === 0 ? (
        <div className="md-empty">진행 중인 계획이 없습니다. 목표를 입력하면 이슈로 나눠 순서대로 진행합니다.</div>
      ) : (
        plans.map((p) => (
          <a key={p.id} className="rrow" href={appUrl(`/agent#p=${p.id}`)} title={p.note ?? p.title}>
            <span className={`badge ${PLAN_BADGE[p.state][0]}`}>{PLAN_BADGE[p.state][1]}</span>
            <span className="rp" title={p.project}>
              {shortEntry(p.project)}
            </span>
            <span className="rq">{p.title}</span>
            {deployFailed(rest.watch, p.project) ? <span className="badge err">배포 실패</span> : null}
            <span className="rw">{progressLine({ ...p, current: null })}</span>
          </a>
        ))
      )}
    </section>
  );
}

function ResearchCard({ rest }: { readonly rest: Rest | null }) {
  const threads = rest?.research?.threads ?? [];
  const routines = (rest?.routines?.routines ?? [])
    .filter((r) => r.enabled && r.nextRunAt)
    .sort((a, b) => ((a.nextRunAt ?? '') < (b.nextRunAt ?? '') ? -1 : 1));
  const first = routines[0];
  return (
    <section className="card">
      <h2>
        <span className="ic">
          <Search />
        </span>
        조사
        <span className="sp" />
        <a className="more" href={appUrl('/research')}>
          조사로 가기 <Arrow />
        </a>
      </h2>
      <div id="homeResearch">
        {rest === null ? (
          <div className="skel" style={{ margin: '6px 0' }} />
        ) : (
          <>
            {threads.length === 0 ? (
              <div className="md-empty">아직 조사가 없습니다. 소스를 분석해 정리해 달라는 질문을 올려 보세요.</div>
            ) : (
              threads.slice(0, 6).map((t) => (
                <a key={t.id} className="rrow" href={appUrl(`/research#r=${t.id}`)}>
                  <span className={`badge ${R_CLS[t.state] ?? 'gray'}`}>{R_KOR[t.state] ?? t.state}</span>
                  <span className="rp" title={t.projects.join(', ')}>
                    {t.projects.map(shortEntry).join(' + ')}
                  </span>
                  <span className="rq" title={t.question}>
                    {t.question}
                  </span>
                  {t.verifyState && R_VERIFY[t.verifyState] ? <span className="rw">{R_VERIFY[t.verifyState]}</span> : null}
                  <span className="rw">{ago(t.updatedAt)}</span>
                </a>
              ))
            )}
            {first !== undefined ? (
              // 루틴(예약 질의): 켜진 것 중 가장 먼저 돌 것 한 줄
              <a className="rrow" href={appUrl('/research')}>
                <span className="badge info">루틴 {routines.length}</span>
                <span className="rq" title={routines.map((r) => r.name).join(', ')}>
                  다음 실행: {first.name}
                </span>
                <span className="rw">{fmt(first.nextRunAt)}</span>
              </a>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

function WorkspaceCard({ rest, data }: { readonly rest: Rest | null; readonly data: HomeData }) {
  // 등록된 작업 공간이 없으면 카드를 숨긴다
  if (workspacesOf(data).length === 0) {
    return null;
  }
  const cut = (s: string) => s.replace(/\s+/g, ' ').trim();
  const list = rest?.recent ?? [];
  return (
    <section className="card" id="homeWsCard">
      <h2>
        <span className="ic">
          <Terminal size={14} />
        </span>
        작업 공간
        <span className="sp" />
        <a className="more" href={appUrl('/workspace')}>
          작업 공간으로 가기 <Arrow />
        </a>
      </h2>
      <div id="homeWorkspace">
        {list.length === 0 ? (
          <div className="md-empty">아직 대화가 없습니다. 작업 공간에서 할 일을 입력해 보세요.</div>
        ) : (
          list.map((t) => (
            <a key={t.id} className="rrow" href={appUrl(`/workspace#w=${t.workspaceId}&t=${t.id}`)}>
              <span className={`badge ${R_CLS[t.state] ?? 'gray'}`}>{W_KOR[t.state] ?? t.state}</span>
              <span className="rp" title={t.workspace ?? ''}>
                {t.workspace}
              </span>
              <span className="rq" title={cut(t.title).slice(0, 300)}>
                {cut(t.title).slice(0, 160)}
              </span>
              <span className="rw">{ago(t.updatedAt)}</span>
            </a>
          ))
        )}
      </div>
    </section>
  );
}

function PortsCard({ rest }: { readonly rest: Rest | null }) {
  const ports = rest?.platform?.ports ?? [];
  return (
    <section className="card">
      <h2>
        <span className="ic">
          <Branch />
        </span>
        연동 상태
        <span className="sp" />
        <a className="more" href={appUrl('/settings#s=system')}>
          설정 열기 <Arrow />
        </a>
      </h2>
      <div id="homePorts">
        {rest === null ? (
          <div className="skel" style={{ margin: '6px 0' }} />
        ) : ports.length === 0 ? (
          <div className="md-empty">상태 조회 실패</div>
        ) : (
          ports.map((p) => {
            const b = P_BADGE[p.status] ?? (['gray', p.status] as const);
            return (
              <div key={p.port} className="prow">
                <span className={`badge ${b[0]}`}>{b[1]}</span>
                <b>{p.label}</b>
                <span className="pv">{p.provider}</span>
                <span className="ps" title={p.summary}>
                  {p.summary}
                </span>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}

function Meter({ label, pct, sub }: { readonly label: string; readonly pct: number; readonly sub: string }) {
  const k = pct >= 90 ? 'err' : pct >= 70 ? 'warn' : '';
  return (
    <div className={`meter ${k}`}>
      <div className="mh">
        <span>{label}</span>
        <span>
          <b>{Math.round(pct)}%</b> 사용{sub ? ` · ${sub}` : ''}
        </span>
      </div>
      <div className="bar">
        <i style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
      </div>
    </div>
  );
}

function UsageCard({ rest }: { readonly rest: Rest | null }) {
  const us = rest?.usage ?? null;
  const plan = us?.plan ?? null;
  const hourly = us?.hourly24h ?? [];
  const hmax = Math.max(1, ...hourly);
  return (
    <section className="card">
      <h2>
        <span className="ic">
          <Pulse />
        </span>
        Claude 사용량
        <span className="sp" />
        <span className="hint" id="usageSrc">
          {us === null
            ? ''
            : plan
              ? plan.stale
                ? '구독 사용률(이전 값 — API 재시도 대기)'
                : '구독 사용률(실제값)'
              : '토큰 집계 추정(실제와 다를 수 있음)'}
        </span>
      </h2>
      <div id="homeUsage">
        {rest === null ? (
          <div className="skel" style={{ margin: '6px 0' }} />
        ) : us === null ? (
          <div className="md-empty">사용량 조회 실패</div>
        ) : (
          <>
            {plan?.fiveHour ? (
              <Meter label="5시간 창" pct={plan.fiveHour.percent} sub={`초기화 ${plan.fiveHour.resetsAtText ?? ''}`} />
            ) : (
              <Meter label="5시간 창(추정)" pct={us.budget.usedPct} sub="" />
            )}
            {plan?.sevenDay ? (
              <Meter label="7일 창" pct={plan.sevenDay.percent} sub={`초기화 ${plan.sevenDay.resetsAtText ?? ''}`} />
            ) : null}
            <div className="hours" title="최근 24시간 시간대별 토큰">
              {hourly.map((v, i) => (
                <i
                  key={i}
                  className={i === hourly.length - 1 ? 'now' : ''}
                  style={{ height: `${Math.round((v / hmax) * 100)}%` }}
                  title={kfmt(v)}
                />
              ))}
            </div>
            <div className="ulist">
              {us.byModel24h.length === 0 ? (
                <span>최근 24시간 호출 없음</span>
              ) : (
                us.byModel24h.map((m) => (
                  <span key={m.model}>
                    <b className={`m-${m.model}`}>{m.model}</b> ↑{kfmt(m.in)} ↓{kfmt(m.out)} · {m.calls}회
                  </span>
                ))
              )}
            </div>
            <div className="ulist">
              {us.bySource24h.map((m) => (
                <span key={m.source}>
                  <b>{SRC_KO[m.source] ?? m.source}</b> {m.calls}회 · ↑{kfmt(m.in)}
                </span>
              ))}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
