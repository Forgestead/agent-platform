import type { IssueSessionView } from '@api/agent.ts';
import type { IssueEventView } from '@api/common.ts';
import type { PlanView } from '@api/plan.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { type ReactNode, useMemo } from 'react';

import { useNow } from '../../lib/awake.tsx';
import { fmt, stateClass } from '../../lib/format.ts';
import { Branch, Ext, ListTree, Terminal } from '../../ui/icons.tsx';
import { branchUrl, httpUrl, isActive, sha7, stateName, statsOf } from './view.ts';

function Stat({
  label,
  value,
  unit,
  title,
}: {
  readonly label: string;
  readonly value: string | number;
  readonly unit?: string;
  readonly title?: string;
}) {
  return (
    <div className="stat" title={title}>
      <div className="l">{label}</div>
      <div className="v">
        {value}
        {unit ? <small>{unit}</small> : null}
      </div>
    </div>
  );
}

export function Hero({
  s,
  plan,
  onWorkspace,
  children,
}: {
  readonly s: IssueSessionView;
  /** 이 이슈를 등록한 계획. 있으면 제목은 계획의 것이다(이슈 제목은 카드 줄에 있다) */
  readonly plan: PlanView | null;
  readonly onWorkspace: (s: IssueSessionView) => void;
  /** 오른쪽 위의 보기 설정과 중단 */
  readonly children: ReactNode;
}) {
  const issueUrl = httpUrl(s.issueUrl);
  return (
    <section className="hero">
      <div className="ht">
        <div className="crumbs">
          <span className="proj" id="dProj">
            {s.projectPath}
          </span>
          <span className="iid" id="dIid">
            {plan !== null ? '계획에서 시작, ' : ''}이슈 #{s.issueNumber}
          </span>
          <span className={`badge ${stateClass(s.state)}`} id="dState">
            {stateName(s.state)}
          </span>
        </div>
        <h1>{(plan !== null ? plan.title : s.issueTitle) || '(제목 없음)'}</h1>
      </div>
      <div className="hb" id="dLinks">
        {plan !== null ? (
          <a className="btn sm" id="btnPlan" href={appUrl(`/agent#p=${plan.id}`)}>
            <ListTree size={13} />
            목표와 계획 보기
          </a>
        ) : null}
        {issueUrl !== null ? (
          <a className="btn sm" href={issueUrl} target="_blank" rel="noopener">
            <Ext />
            GitHub 이슈
          </a>
        ) : null}
        {s.designText || s.changeSummary ? (
          <button
            type="button"
            className="btn sm"
            title="이 세션의 설계안·변경 요약·검증 결과를 작업 공간의 입력칸에 넣습니다 — 내 폴더에서 이어서 수정하거나 확인할 때"
            onClick={() => onWorkspace(s)}
          >
            <Terminal size={13} />
            작업 공간으로
          </button>
        ) : null}
        {children}
      </div>
    </section>
  );
}

/** 브랜치, 커밋, PR(생긴 것만) */
export function Links({ s }: { readonly s: IssueSessionView }) {
  const tree = branchUrl(httpUrl(s.issueUrl), s.branchName);
  const prUrl = httpUrl(s.prUrl);
  // 지금 head(CI 수정·피드백 커밋이 더해지면 바뀐다) — PR 기록·「병합」 버튼과 같은 커밋. head 를 모르는 세션은 첫 푸시 커밋
  const commit = s.headSha || s.commitSha;
  if (tree === null && prUrl === null && !commit) {
    return null;
  }
  return (
    <div className="links">
      {prUrl !== null ? (
        <a className="lbtn" href={prUrl} target="_blank" rel="noopener">
          <Ext />
          Pull Request
        </a>
      ) : null}
      {tree !== null && s.branchName ? (
        <a className="lbtn" href={tree} target="_blank" rel="noopener">
          <Branch />
          <code>{s.branchName}</code>
        </a>
      ) : null}
      {commit ? (
        <span className="lbtn" id="dCommit" title={commit}>
          커밋 <code>{sha7(commit)}</code>
        </span>
      ) : null}
    </div>
  );
}

/** 합계 칸(진행 중이면 5초마다 걸린 시간을 다시 센다) */
export function Stats({ s, events }: { readonly s: IssueSessionView; readonly events: readonly IssueEventView[] }) {
  const now = useNow(5000, isActive(s.state));
  // 시계는 5초마다만 고친다 — 그 사이 이벤트가 오면 지금 시각으로 센다
  const t = useMemo(() => statsOf(s, events, Math.max(now, Date.now())), [s, events, now]);
  return (
    <div className="stats" id="dStats">
      <Stat label="경과" value={t.elapsed} />
      <Stat label="피드백" value={s.feedbackRounds} unit="회" />
      <Stat label="Claude 실행" value={t.claudeRuns} unit="회" />
      <Stat label="도구 호출" value={t.tools} unit="회" />
      <Stat label="토큰" value={t.tokens} title="입력(캐시 포함) ↑ · 출력 ↓" />
      <Stat label="시작" value={fmt(s.createdAt)} />
    </div>
  );
}
