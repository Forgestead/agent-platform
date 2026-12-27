import { type Plan, planOpen, planState, repoName } from '../../lib/dev.ts';
import { okOrThrow } from '../../lib/hub.ts';
import { usePoll } from '../../lib/poll.ts';
import { href } from '../../lib/route.ts';
import { Block, Fold, Folds, Foot, Lead, Steps } from '../../ui/Decide.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Md } from '../../ui/Md.tsx';
import { Act, Badge, Head, Loaded, Note } from '../../ui/parts.tsx';
import { Write } from '../../ui/Sheet.tsx';

type Move = 'approve' | 'pause' | 'resume' | 'skip' | 'close';

const ISSUES: Readonly<Record<string, string>> = { RUNNING: '진행 중', DONE: '완료', SKIPPED: '건너뜀' };
const DONE: Readonly<Record<Move | 'revise', string>> = {
  approve: '승인했습니다. 첫 이슈부터 시작합니다.',
  revise: '이슈를 다시 나눕니다.',
  pause: '일시정지했습니다.',
  resume: '이어서 진행합니다.',
  skip: '이슈를 건너뛰었습니다.',
  close: '계획을 닫았습니다.',
};
const STEPS = ['조사', '승인', '개발', '완료'] as const;
const stepOf = (state: string): number =>
  state === 'REVIEW' ? 1 : state === 'RUNNING' || state === 'PAUSED' ? 2 : state === 'DONE' ? 3 : 0;

/** 계획 하나: 무엇을 어떤 순서로 하는지 보고 승인하거나 다시 나누게 한다. 이슈를 하나씩 고치는 것은 PC 에서 한다 */
export function PlanScreen({ id }: { readonly id: number }) {
  const hub = useHub();
  const at = `/api/plans/${id}`;
  const poll = usePoll<Plan>(`plan:${id}`, () => hub.get('dev', at), 6000);
  const post = async (what: Move | 'revise', fields: Readonly<Record<string, string>> = {}): Promise<string> => {
    okOrThrow(await hub.form<{ ok: boolean; result: string }>('dev', `${at}/${what}`, fields));
    await poll.reload();
    return DONE[what];
  };
  const move = (what: Move) => () => post(what);
  const p = poll.data;
  return (
    <>
      <Head title="계획" back="#/dev">
        {p !== null && <Badge tone={planState(p.state).tone}>{planState(p.state).label}</Badge>}
      </Head>
      <main>
        <Loaded from={poll}>
          {(d) => {
            const now = d.issues.find((i) => i.state === 'RUNNING');
            return (
              <>
                <Lead
                  tag={d.state === 'REVIEW' ? '계획 승인' : '계획'}
                  place={repoName(d.project)}
                  title={d.state === 'REVIEW' ? `「${d.title}」을 이슈 ${d.total}개로 나눠 진행할까요?` : d.title}
                >
                  {d.state !== 'REVIEW' && <Steps steps={STEPS} step={stepOf(d.state)} labels />}
                </Lead>
                {d.note !== null && <Note tone={d.state === 'FAILED' ? 'fail' : 'wait'}>{d.note}</Note>}
                {d.waiting !== null && <Note>다음 이슈를 시작하지 않고 기다립니다. {d.waiting}</Note>}
                {d.state === 'DRAFTING' && <p className="working">저장소를 조사해 이슈로 나누는 중입니다</p>}
                {now?.session != null && (
                  <div className="actions">
                    <a className="btn main" href={href('dev', 'session', now.session.id)}>
                      진행 중인 이슈 보기
                    </a>
                  </div>
                )}
                {d.summary !== '' && (
                  <Block title="나눈 방법">
                    <Md text={d.summary} />
                  </Block>
                )}
                {d.issues.length > 0 && (
                  <Block title="진행 순서">
                    <Folds>
                      {d.issues.map((i, n) => (
                        <Fold
                          key={i.id}
                          title={`${n + 1}. ${i.title}`}
                          {...(ISSUES[i.state] === undefined ? {} : { note: ISSUES[i.state]! })}
                        >
                          <Md text={i.body} />
                          {i.session !== null && <a href={href('dev', 'session', i.session.id)}>진행 보기</a>}
                        </Fold>
                      ))}
                    </Folds>
                  </Block>
                )}
                {d.goal.trim() !== d.title && (
                  <Folds>
                    <Fold title="입력한 목표">
                      <Md text={d.goal} />
                    </Fold>
                  </Folds>
                )}
                {planOpen(d.state) && (
                  <div className="actions end">
                    <Act kind="danger" ask="이 계획을 닫을까요? 등록한 이슈와 진행 중인 작업은 그대로 남습니다." run={move('close')}>
                      계획 닫기
                    </Act>
                  </div>
                )}
              </>
            );
          }}
        </Loaded>
      </main>
      {p?.state === 'REVIEW' && (
        <Foot>
          <Write
            label="다시 나누기"
            title="이슈 다시 나누기"
            placeholder="예: 2번과 3번을 하나로 합쳐 주세요"
            sends={[{ label: '다시 나누기', run: (opinion) => post('revise', { opinion }) }]}
          />
          <Act kind="main" run={move('approve')}>
            승인하고 시작
          </Act>
        </Foot>
      )}
      {p?.state === 'FAILED' && (
        <Foot>
          <Write
            label="다시 시도"
            title="다시 시도"
            placeholder="추가할 내용(선택)"
            kind="main"
            optional
            sends={[{ label: '다시 시도', run: (opinion) => post('revise', { opinion }) }]}
          />
        </Foot>
      )}
      {p?.state === 'RUNNING' && (
        <Foot>
          <Act run={move('pause')}>일시정지</Act>
        </Foot>
      )}
      {p?.state === 'PAUSED' && (
        <Foot>
          {p.current !== null && (
            <Act ask={`「${p.current}」 이슈를 건너뛰고 다음으로 넘어갈까요?`} run={move('skip')}>
              이 이슈 건너뛰기
            </Act>
          )}
          <Act kind="main" run={move('resume')}>
            이어서 진행
          </Act>
        </Foot>
      )}
    </>
  );
}
