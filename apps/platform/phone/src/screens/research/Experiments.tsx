import { usePoll } from '../../lib/poll.ts';
import { type Experiment, experimentBadge, experimentTitle, type LabRun } from '../../lib/research.ts';
import { href } from '../../lib/route.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Blank, Loaded, Row } from '../../ui/parts.tsx';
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
              card: (
                <Row
                  key={`e${e.id}`}
                  href={href('research', project, 'experiment', e.id)}
                  title={experimentTitle(e)}
                  {...experimentBadge(e)}
                  at={e.createdAt}
                />
              ),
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
