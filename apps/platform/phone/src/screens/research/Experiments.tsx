import { useState } from 'react';

import { usePoll } from '../../lib/poll.ts';
import { type Experiment, experimentStatus, experimentTitle, type LabRun } from '../../lib/research.ts';
import { href } from '../../lib/route.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { LongMd } from '../../ui/Md.tsx';
import { Act, Badge, Blank, Loaded } from '../../ui/parts.tsx';
import { RunRow } from './team.tsx';

export function Experiments({ project }: { readonly project: number }) {
  const hub = useHub();
  const at = `/api/projects/${project}/harness/runs`;
  const poll = usePoll<{ readonly mine: readonly Experiment[]; readonly team: readonly LabRun[] }>(
    `exp:${project}`,
    async () => {
      const [mine, team] = await Promise.all([
        hub.get<readonly Experiment[]>('research', `/api/projects/${project}/experiments`),
        // 에이전트의 실험을 읽지 못해도 직접 실행한 실험은 보인다
        hub.get<readonly LabRun[]>('research', at).catch(() => []),
      ]);
      return { mine, team };
    },
    10_000,
  );
  return (
    <main>
      <Loaded from={poll}>
        {({ mine, team }) => {
          const cards = [
            ...mine.map((e) => ({
              first: e.status === 'PLANNED',
              at: e.createdAt,
              card: <ExperimentCard key={`e${e.id}`} e={e} reload={poll.reload} />,
            })),
            ...team.map((r) => ({
              first: false,
              at: r.startedAt,
              card: <RunRow key={`r${r.id}`} r={r} path={`${at}/${r.id}`} reload={poll.reload} task={project} />,
            })),
          ];
          return cards.length === 0 ? (
            <Blank icon="research">아직 실험이 없습니다. 「대화」에서 실험 계획을 요청하세요.</Blank>
          ) : (
            // 승인할 계획을 먼저, 나머지는 최근 것부터
            cards.sort((a, b) => Number(b.first) - Number(a.first) || b.at - a.at).map((c) => c.card)
          );
        }}
      </Loaded>
    </main>
  );
}

function ExperimentCard({ e, reload }: { readonly e: Experiment; readonly reload: () => Promise<void> }) {
  const hub = useHub();
  const [feedback, setFeedback] = useState('');
  const st = experimentStatus(e.status);
  const planned = e.status === 'PLANNED';
  return (
    <div className={`card${planned ? ' wait' : ''}`}>
      <p className="card-title">
        {experimentTitle(e)} <Badge tone={st.tone}>{st.label}</Badge>
      </p>
      <p className="muted">직접 실행{e.status === 'DONE' ? ', 검증을 거치지 않은 결과' : ''}</p>
      <p>{e.hypothesis}</p>
      {e.metrics.length > 0 && (
        <p className="muted">{e.metrics.map((m) => `${m.name} ${m.value}${m.unit === null ? '' : ` ${m.unit}`}`).join(', ')}</p>
      )}
      {e.conclusion !== null && <LongMd text={e.conclusion} />}
      <details open={planned}>
        <summary>계획(약 {e.plan.estimatedMinutes}분)</summary>
        <ol>
          {e.plan.steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
        {e.plan.commands.length > 0 && <pre>{e.plan.commands.join('\n')}</pre>}
      </details>
      {planned ? (
        <>
          <div className="actions">
            <Act
              kind="main"
              ask="PC의 샌드박스에서 이 계획대로 실행할까요?"
              run={async () => {
                await hub.act('research', 'POST', `/api/experiments/${e.id}/approve`);
                await reload();
                return '실험을 큐에 넣었습니다.';
              }}
            >
              승인하고 실행
            </Act>
            <Act
              kind="danger"
              ask="이 계획을 버릴까요?"
              run={async () => {
                await hub.act('research', 'POST', `/api/experiments/${e.id}/discard`);
                await reload();
                return '계획을 버렸습니다.';
              }}
            >
              버리기
            </Act>
          </div>
          <label className="field">
            수정할 점
            <textarea rows={3} value={feedback} onChange={(x) => setFeedback(x.target.value)} />
          </label>
          <Act
            disabled={feedback.trim() === ''}
            run={async () => {
              await hub.act('research', 'POST', `/api/experiments/${e.id}/feedback`, { text: feedback.trim() });
              setFeedback('');
              await reload();
              return '계획을 다시 세웁니다.';
            }}
          >
            수정해서 다시 계획하기
          </Act>
        </>
      ) : (
        e.runJobId !== null && (
          <a className="btn plain" href={href('research', 'job', e.runJobId)}>
            실행 기록
          </a>
        )
      )}
    </div>
  );
}
