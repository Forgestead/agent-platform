import { usePoll } from '../../lib/poll.ts';
import { type Experiment, experimentBadge } from '../../lib/research.ts';
import { go, href } from '../../lib/route.ts';
import { Block, Facts, Fold, Folds, Foot, Lead } from '../../ui/Decide.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Md } from '../../ui/Md.tsx';
import { Act, Badge, Empty, Head, Loaded } from '../../ui/parts.tsx';
import { Write } from '../../ui/Sheet.tsx';

/** 직접 실행하는 실험 하나: 계획이면 승인할 것을, 끝났으면 결론을 먼저 보인다 */
export function ExperimentScreen({ project, id }: { readonly project: number; readonly id: number }) {
  const hub = useHub();
  const back = href('research', project, 'experiments');
  const poll = usePoll<readonly Experiment[]>(`exps:${project}`, () => hub.get('research', `/api/projects/${project}/experiments`), 10_000);
  const e = poll.data?.find((x) => x.id === id);
  const planned = e?.status === 'PLANNED';
  const post = async (what: string, done: string, body?: unknown): Promise<string> => {
    await hub.act('research', 'POST', `/api/experiments/${id}/${what}`, body);
    await poll.reload();
    return done;
  };
  return (
    <>
      <Head title={e === undefined ? '실험' : `실험 ${String(e.no).padStart(2, '0')}`} back={back}>
        {e !== undefined && !planned && <Badge tone={experimentBadge(e).tone}>{experimentBadge(e).label}</Badge>}
      </Head>
      <main>
        <Loaded from={poll}>
          {() =>
            e === undefined ? (
              <Empty>없는 실험입니다.</Empty>
            ) : (
              <>
                <Lead tag={planned ? '실험 계획 승인' : '실험'} title={planned ? `「${e.title}」 실험을 시작할까요?` : e.title} />
                {e.conclusion !== null && (
                  <Block title="결론">
                    <Md text={e.conclusion} />
                  </Block>
                )}
                {e.metrics.length > 0 && (
                  <Facts
                    facts={e.metrics.map((m) => ({
                      label: m.name,
                      value: `${m.value.toLocaleString('ko-KR')}${m.unit === null ? '' : ` ${m.unit}`}`,
                      bar: null,
                      note: null,
                    }))}
                  />
                )}
                <Block title="확인하려는 것">
                  <p>{e.hypothesis}</p>
                </Block>
                {planned && (
                  <>
                    <Block title="이렇게 합니다">
                      <ol>
                        {e.plan.steps.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ol>
                      <p className="muted">PC의 샌드박스에서 약 {e.plan.estimatedMinutes}분 걸립니다.</p>
                    </Block>
                  </>
                )}
                <Folds>
                  {!planned && (
                    <Fold title="계획">
                      <ol>
                        {e.plan.steps.map((s) => (
                          <li key={s}>{s}</li>
                        ))}
                      </ol>
                    </Fold>
                  )}
                  {e.plan.commands.length > 0 && (
                    <Fold title="실행할 명령">
                      <pre>{e.plan.commands.join('\n')}</pre>
                    </Fold>
                  )}
                </Folds>
                {e.status === 'DONE' && <p className="hint">직접 실행한 실험이라 독립 검증을 거치지 않았습니다.</p>}
                {e.runJobId !== null && (
                  <a className="btn plain wide" href={href('research', 'job', e.runJobId)}>
                    실행 기록 보기
                  </a>
                )}
                {planned && (
                  <div className="actions end">
                    <Act
                      kind="danger"
                      ask="이 계획을 버릴까요?"
                      run={async () => {
                        const done = await post('discard', '계획을 버렸습니다.');
                        go(back);
                        return done;
                      }}
                    >
                      계획 버리기
                    </Act>
                  </div>
                )}
              </>
            )
          }
        </Loaded>
      </main>
      {planned && (
        <Foot>
          <Write
            label="수정 요청"
            title="계획을 어떻게 바꿀까요?"
            sends={[{ label: '계획 다시 세우기', run: (text) => post('feedback', '계획을 다시 세웁니다.', { text }) }]}
          />
          <Act kind="main" run={() => post('approve', '실험을 대기열에 넣었습니다.')}>
            승인하고 실행
          </Act>
        </Foot>
      )}
    </>
  );
}
