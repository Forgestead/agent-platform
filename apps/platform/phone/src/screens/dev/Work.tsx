import {
  type AskOptions,
  type Candidate,
  candidateKind,
  type DevOverview,
  type DevSession,
  OVERVIEW_PATH,
  type PlanList,
  planOpen,
  planState,
  planWaits,
  repoName,
  sessionRef,
  stateName,
  stateTone,
} from '../../lib/dev.ts';
import { ago } from '../../lib/format.ts';
import { usePoll } from '../../lib/poll.ts';
import { href } from '../../lib/route.ts';
import { Fold, Folds } from '../../ui/Decide.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Blank, Loaded, Note, Row, Section } from '../../ui/parts.tsx';
import { NoProject } from './Issues.tsx';

interface WorkData {
  readonly ov: DevOverview;
  readonly plans: PlanList['plans'];
  readonly candidates: readonly Candidate[];
  /** 관리하는 프로젝트가 하나도 없다 */
  readonly empty: boolean;
}

const ENDED_MAX = 20;

/** 작업: 이슈, 계획, 이슈 후보를 한 목록에. 확인할 것이 먼저다 */
export function Work() {
  const hub = useHub();
  const poll = usePoll<WorkData>(
    'work',
    async () => {
      // 계획과 이슈 후보는 옛 개발 플랫폼에 없다. 읽지 못해도 이슈는 보인다
      const [ov, plans, watch, options] = await Promise.all([
        hub.get<DevOverview>('dev', OVERVIEW_PATH),
        hub.get<PlanList>('dev', '/api/plans').catch(() => null),
        hub.get<{ readonly candidates: readonly Candidate[] }>('dev', '/api/watch').catch(() => null),
        hub.get<AskOptions>('dev', '/api/research/options').catch(() => null),
      ]);
      return { ov, plans: plans?.plans ?? [], candidates: watch?.candidates ?? [], empty: options?.projects.length === 0 };
    },
    6000,
  );
  const session = (s: DevSession) => (
    <Row
      key={`s${s.id}`}
      href={href('dev', 'session', s.id)}
      title={s.issueTitle ?? '(제목 없음)'}
      meta={sessionRef(s)}
      label={stateName(s.state)}
      tone={stateTone(s.state)}
      at={s.updatedAt}
    />
  );
  const plan = (p: PlanList['plans'][number]) => (
    <Row
      key={`p${p.id}`}
      href={href('dev', 'plan', p.id)}
      title={p.title}
      meta={p.state === 'DRAFTING' ? '계획' : `계획, 이슈 ${p.finished}/${p.total}`}
      {...planState(p.state)}
      at={p.updatedAt}
    />
  );
  return (
    <>
      <Loaded from={poll}>
        {({ ov, plans, candidates, empty }) => {
          const waiting = ov.sessions.filter((s) => s.waiting && !ov.busyIds.includes(s.id));
          const active = ov.sessions.filter((s) => s.active && !waiting.includes(s));
          const ended = ov.sessions.filter((s) => !s.active && !s.waiting).slice(0, ENDED_MAX);
          const open = plans.filter((p) => planOpen(p.state));
          const asks = open.filter(planWaits);
          const going = open.filter((p) => !planWaits(p));
          const todo = waiting.length + asks.length + candidates.length;
          const live = active.length + going.length;
          return (
            <>
              {!empty && (
                <div className="actions top two">
                  <a className="btn main" href="#/dev/start">
                    이슈 작업 시작
                  </a>
                  <a className="btn plain" href="#/dev/new">
                    새 이슈
                  </a>
                </div>
              )}
              {!ov.enabled && <Note tone="wait">이슈 에이전트가 중지되어 있습니다. PC에서 실행하세요.</Note>}
              {todo > 0 && (
                <Section title="확인할 일" count={todo}>
                  {waiting.map(session)}
                  {asks.map(plan)}
                  {candidates.map((c) => (
                    <Row
                      key={`c${c.id}`}
                      href={href('dev', 'candidate', c.id)}
                      title={c.title}
                      meta={`이슈 후보, ${repoName(c.project)}`}
                      label={candidateKind(c.kind)}
                      tone={c.kind === 'dependency' || c.kind === 'sent' ? 'muted' : 'fail'}
                      at={c.at}
                    />
                  ))}
                </Section>
              )}
              {live > 0 && (
                <Section title="진행 중" count={live}>
                  {going.map(plan)}
                  {active.map(session)}
                </Section>
              )}
              {ended.length > 0 && (
                <Folds>
                  <Fold title={`완료한 작업 ${ended.length}건`} note={ago(ended[0]!.updatedAt)}>
                    {ended.map(session)}
                  </Fold>
                </Folds>
              )}
              {todo + live + ended.length === 0 && (
                <>
                  {empty ? <NoProject /> : <Blank icon="dev">아직 시작한 작업이 없습니다. 이슈를 선택하면 Claude가 PR까지 만듭니다.</Blank>}
                </>
              )}
            </>
          );
        }}
      </Loaded>
    </>
  );
}
