import { type Candidate, candidateKind, repoName } from '../../lib/dev.ts';
import { okOrThrow } from '../../lib/hub.ts';
import { usePoll } from '../../lib/poll.ts';
import { go } from '../../lib/route.ts';
import { Foot, Lead } from '../../ui/Decide.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Md } from '../../ui/Md.tsx';
import { Act, Empty, Head, Loaded } from '../../ui/parts.tsx';

/** 이슈 후보 하나: 이슈로 등록해 시작하거나 닫는다 */
export function CandidateScreen({ id }: { readonly id: number }) {
  const hub = useHub();
  const poll = usePoll<{ readonly candidates: readonly Candidate[] }>('watch', () => hub.get('dev', '/api/watch'), null);
  const c = poll.data?.candidates.find((x) => x.id === id);
  const act = (what: 'pick' | 'dismiss') => async (): Promise<string> => {
    okOrThrow(await hub.form<{ ok: boolean; result: string }>('dev', `/api/watch/candidates/${id}/${what}`, {}));
    go('#/dev');
    return what === 'pick' ? '이슈로 등록하고 작업을 시작했습니다.' : '이슈 후보를 닫았습니다.';
  };
  return (
    <>
      <Head title="이슈 후보" back="#/dev" />
      <main>
        <Loaded from={poll}>
          {() =>
            c === undefined ? (
              <Empty>이미 처리한 이슈 후보입니다.</Empty>
            ) : (
              <>
                <Lead tag={candidateKind(c.kind)} place={c.from ?? repoName(c.project)} title={c.title} />
                <div className="card">
                  <Md text={c.body} />
                </div>
                {c.url !== null && (
                  <p className="links">
                    <a href={c.url} target="_blank" rel="noreferrer">
                      GitHub에서 보기
                    </a>
                  </p>
                )}
              </>
            )
          }
        </Loaded>
      </main>
      {c !== undefined && (
        <Foot>
          <Act run={act('dismiss')}>닫기</Act>
          <Act kind="main" run={act('pick')}>
            이슈로 등록하고 시작
          </Act>
        </Foot>
      )}
    </>
  );
}
