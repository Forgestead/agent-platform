import { useState } from 'react';

import { usePoll } from '../../lib/poll.ts';
import {
  approvalStage,
  type Ask,
  type ClaimCheck,
  type LabApproval,
  rejectable,
  type ResearchProject,
  stageName,
} from '../../lib/research.ts';
import { go, href } from '../../lib/route.ts';
import { Block, Callout, Facts, Fold, Folds, Foot, Lead, Options } from '../../ui/Decide.tsx';
import { useHub } from '../../ui/hub-context.tsx';
import { Md, Proposal } from '../../ui/Md.tsx';
import { Act, Empty, Head, Loaded } from '../../ui/parts.tsx';
import { Write } from '../../ui/Sheet.tsx';

const SAVED = '저장했습니다. 이 결정에 따라 이어서 진행합니다.';

interface Data {
  readonly project: ResearchProject | undefined;
  readonly check: ClaimCheck | null;
  readonly approvals: readonly LabApproval[];
}

/** 결정 하나: 질문, 알게 된 것, 추천과 근거, 선택지. 나머지는 접는다. `id` 는 `ask-…` 나 `approval-…` 다 */
export function Decide({ project, id }: { readonly project: number; readonly id: string }) {
  const hub = useHub();
  const base = `/api/projects/${project}`;
  const back = href('research', project);
  const poll = usePoll<Data>(
    `decide:${project}`,
    async () => {
      const [list, check, approvals] = await Promise.all([
        hub.get<readonly ResearchProject[]>('research', '/api/projects'),
        hub.get<ClaimCheck>('research', `${base}/claim-check`).catch(() => null),
        hub.get<readonly LabApproval[]>('research', `${base}/harness/approvals`).catch(() => []),
      ]);
      return { project: list.find((p) => p.id === project), check, approvals };
    },
    // 확인 자료는 결정이 올라온 뒤에 만들어진다
    (d) => (d?.approvals.some((a) => a.briefState === 'WRITING') === true ? 6000 : null),
  );
  const ask = poll.data?.check?.asks?.find((a) => `ask-${a.id}` === id && a.answer === null);
  const approval = poll.data?.approvals.find((a) => `approval-${a.id}` === id && a.state === 'PENDING');
  const send = async (path: string, body: unknown): Promise<string> => {
    await hub.act('research', 'POST', `${base}${path}`, body);
    go(back);
    return SAVED;
  };
  return (
    <>
      <Head title={poll.data?.project?.name ?? '결정'} back={back} />
      {ask !== undefined ? (
        <AskBody
          ask={ask}
          names={poll.data?.check?.items ?? []}
          send={(choice) => send(`/claim-check/asks/${encodeURIComponent(ask.id)}`, { choice })}
        />
      ) : approval !== undefined ? (
        <ApprovalBody
          a={approval}
          stage={stageName(approvalStage(approval.kind, poll.data?.project?.stage ?? ''))}
          send={(body) => send(`/harness/approvals/${approval.id}`, body)}
        />
      ) : (
        <main>
          <Loaded from={poll}>{() => <Empty>이미 정했거나 바뀐 결정입니다. 현황에서 지금 결정할 것을 확인하세요.</Empty>}</Loaded>
        </main>
      )}
    </>
  );
}

function AskBody({
  ask,
  names,
  send,
}: {
  readonly ask: Ask;
  readonly names: ClaimCheck['items'];
  readonly send: (choice: number) => Promise<string>;
}) {
  const [picked, setPicked] = useState<number | null>(ask.recommend);
  const best = ask.recommend === null ? undefined : ask.options[ask.recommend];
  const about = ask.claims.map((c) => names.find((n) => n.claim === c)?.name?.name ?? c).join(', ');
  return (
    <>
      <main>
        <Lead tag={stageName(ask.stage)} place={about} title={ask.question}>
          <p className="lead-note">{ask.finding}</p>
        </Lead>
        <Callout kind="rec" title={best === undefined ? '추천 없음' : `추천: ${best.label}`}>
          <p>{ask.why}</p>
        </Callout>
        {ask.facts.length > 0 && (
          <Block title="판단에 필요한 근거">
            <Facts facts={ask.facts} />
          </Block>
        )}
        <Block title="선택하면 달라지는 것">
          <Options options={ask.options} recommend={ask.recommend} picked={picked} pick={setPicked} />
        </Block>
        {ask.detail.trim() !== '' && (
          <Folds>
            <Fold title="자세히">
              <Md text={ask.detail} />
            </Fold>
          </Folds>
        )}
      </main>
      <Pick options={ask.options} picked={picked} send={send} />
    </>
  );
}

/** 고른 것의 이름을 단추에 적어, 무엇으로 정하는지 누르기 전에 보인다 */
function Pick({
  options,
  picked,
  send,
  children,
}: {
  readonly options: readonly { readonly label: string }[];
  readonly picked: number | null;
  readonly send: (choice: number) => Promise<string>;
  readonly children?: React.ReactNode;
}) {
  const label = picked === null ? undefined : options[picked]?.label;
  return (
    <Foot>
      {children}
      <Act kind="main" disabled={picked === null} run={() => send(picked!)}>
        {label === undefined ? '하나를 선택하세요' : `「${label}」로 결정`}
      </Act>
    </Foot>
  );
}

function ApprovalBody({
  a,
  stage,
  send,
}: {
  readonly a: LabApproval;
  readonly stage: string;
  readonly send: (body: { readonly approved: boolean; readonly comment: string | null; readonly choice?: number }) => Promise<string>;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const options = a.options ?? [];
  const reject = rejectable(a) && (
    <Write
      label="거절"
      title="거절하는 이유"
      hint="입력하면 에이전트가 반영해 이어서 진행합니다."
      kind="danger"
      optional
      sends={[{ label: '거절하기', run: (text) => send({ approved: false, comment: text === '' ? null : text }) }]}
    />
  );
  return (
    <>
      <main>
        <Lead tag={stage} place={a.kindLabel} title={a.title}>
          <p className="lead-note">{a.brief?.plain ?? a.reason}</p>
        </Lead>
        {a.briefState === 'WRITING' && <p className="muted">확인 자료를 준비하고 있습니다.</p>}
        {a.brief != null && (
          <Callout kind="rec" title="왜 지금 정하나요">
            <p>{a.brief.why}</p>
          </Callout>
        )}
        {options.length > 0 && (
          <Block title="선택하면 달라지는 것">
            <Options options={options} picked={picked} pick={setPicked} />
          </Block>
        )}
        {a.proposal.trim() !== '' && (
          <Folds>
            <Fold title="제안 내용" open={options.length === 0}>
              <Proposal text={a.proposal} />
            </Fold>
          </Folds>
        )}
        {a.brief != null && (
          <Folds>
            <Fold title="가장 약한 점">
              <p>{a.brief.weakest}</p>
            </Fold>
            <Fold title="심사자가 물을 만한 것">
              <ul>
                {a.brief.questions.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
            </Fold>
            <Fold title="요청한 이유">
              <p>{a.reason}</p>
            </Fold>
          </Folds>
        )}
      </main>
      {options.length > 0 ? (
        <Pick options={options} picked={picked} send={(choice) => send({ approved: true, comment: null, choice })}>
          {reject}
        </Pick>
      ) : (
        <Foot>
          {reject}
          <Act kind="main" run={() => send({ approved: true, comment: null })}>
            승인
          </Act>
        </Foot>
      )}
    </>
  );
}
