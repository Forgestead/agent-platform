import { useState } from 'react';

import { type AskOptions, type Candidate, candidateKind, type DevOverview, OVERVIEW_PATH, type PlanList, repoName } from '../../lib/dev.ts';
import { chipsOf, keepProject, lastProject, type ProjectChip, type Task, tasksOf } from '../../lib/dev-tasks.ts';
import { ago } from '../../lib/format.ts';
import { usePoll } from '../../lib/poll.ts';
import { href } from '../../lib/route.ts';
import { Fold, Folds } from '../../ui/Decide.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Icon } from '../../ui/icons.tsx';
import { Act, Blank, Loaded, More, Note, Row, Section } from '../../ui/parts.tsx';
import { NoProject } from './Issues.tsx';

interface WorkData {
  readonly ov: DevOverview;
  readonly plans: PlanList['plans'];
  readonly candidates: readonly Candidate[];
  /** 관리하는 프로젝트. 읽지 못했으면 null */
  readonly projects: readonly string[] | null;
}

const ENDED_MAX = 20;

/** 작업: 계획, GitHub 이슈, 이슈 후보를 한 목록에. 위쪽 줄에서 프로젝트를 고르고, 확인할 것이 먼저다 */
export function Work() {
  const hub = useHub();
  const [chosen, setChosen] = useState(lastProject);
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
      return { ov, plans: plans?.plans ?? [], candidates: watch?.candidates ?? [], projects: options?.projects ?? null };
    },
    6000,
  );
  return (
    <Loaded from={poll}>
      {(d) => {
        const all = tasksOf(d.ov, d.plans);
        const chips = chipsOf(d.projects ?? [], all, d.candidates);
        const project = chips.some((c) => c.path === chosen) ? chosen : '';
        const here = (x: { readonly project: string }): boolean => project === '' || x.project === project;
        const tasks = all.filter(here);
        const candidates = d.candidates.filter(here);
        const asks = tasks.filter((t) => t.group === 'ask');
        const live = tasks.filter((t) => t.group === 'run');
        const ended = tasks.filter((t) => t.group === 'done').slice(0, ENDED_MAX);
        const failed = ended.filter((t) => t.tone === 'fail').length;
        const todo = asks.length + candidates.length;
        const empty = d.projects?.length === 0;
        const row = (t: Task) => (
          <Row
            key={t.key}
            href={t.href}
            title={t.title}
            meta={project === '' ? `${repoName(t.project)}, ${t.meta}` : t.meta}
            label={t.label}
            tone={t.tone}
            at={t.at}
          />
        );
        return (
          <>
            {chips.length > 0 && (
              <Chips
                chips={chips}
                value={project}
                onPick={(path) => {
                  keepProject(path);
                  setChosen(path);
                }}
              />
            )}
            {!empty && (
              <div className="actions start">
                <a className="btn main" href="#/dev/new">
                  새 작업
                </a>
                <Act
                  label="이슈 지금 가져오기"
                  run={async () => {
                    const res = await hub.form<{ result: string }>('dev', '/api/issues-command', { cmd: '스캔' });
                    await poll.reload();
                    return res.result;
                  }}
                >
                  <Icon name="reload" />
                </Act>
              </div>
            )}
            {!d.ov.enabled && <Note tone="wait">이슈 에이전트가 중지되어 있습니다. PC에서 실행하세요.</Note>}
            {todo > 0 && (
              <Section title="확인할 일" count={todo}>
                {asks.map(row)}
                {candidates.map((c) => (
                  <Row
                    key={`c${c.id}`}
                    href={href('dev', 'candidate', c.id)}
                    title={c.title}
                    meta={project === '' ? `${repoName(c.project)}, 이슈 후보` : '이슈 후보'}
                    label={candidateKind(c.kind)}
                    tone={c.kind === 'dependency' || c.kind === 'sent' ? 'muted' : 'fail'}
                    at={c.at}
                  />
                ))}
              </Section>
            )}
            {live.length > 0 && (
              <Section title="진행 중" count={live.length}>
                <More items={live}>{row}</More>
              </Section>
            )}
            {ended.length > 0 && (
              <Folds>
                <Fold title={`끝난 작업 ${ended.length}개${failed > 0 ? ` (실패 ${failed}개)` : ''}`} note={ago(ended[0]!.at)}>
                  {ended.map(row)}
                </Fold>
              </Folds>
            )}
            {todo + live.length + ended.length === 0 &&
              (empty ? (
                <NoProject />
              ) : (
                <Blank icon="dev">아직 시작한 작업이 없습니다. 「새 작업」을 누르면 Claude가 PR까지 만듭니다.</Blank>
              ))}
          </>
        );
      }}
    </Loaded>
  );
}

/** 프로젝트 줄: 옆으로 밀어 고른다 */
function Chips({
  chips,
  value,
  onPick,
}: {
  readonly chips: readonly ProjectChip[];
  readonly value: string;
  readonly onPick: (path: string) => void;
}) {
  return (
    <nav className="chips" aria-label="프로젝트">
      {chips.map((c) => (
        <button key={c.path} type="button" aria-pressed={c.path === value} onClick={() => onPick(c.path)}>
          {c.name}
          {c.ask > 0 && <span className="badge wait">확인 {c.ask}</span>}
          {c.run > 0 && <span className="badge run">진행 {c.run}</span>}
        </button>
      ))}
    </nav>
  );
}
