import { CLAIM_STANDING_LABELS, type ClaimStatus, type GovernanceView } from '@api/harness.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useResource } from '../../lib/resource.ts';
import { hrefOf } from '../../lib/router.ts';
import { AppLink, Empty, Skeleton } from '../../ui/bits.tsx';
import { Target } from '../../ui/icons.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { CheckBadge } from '../../ui/team.tsx';
import { toast } from '../../ui/toast.tsx';
import { claimNotes, claimTone, coreOf } from './claim-status.ts';
import { Governance } from './Governance.tsx';
import { useLoop } from './LoopCard.tsx';

/** 「연구 방향」: 핵심 질문과 하위 주장, 주장마다 지지와 반박, 검증 여부. 전체 기준 문서는 창으로 본다. 없으면 만드는 길을 보인다. */
export function DirectionCard({ projectId, question }: { readonly projectId: number; readonly question: string | null }) {
  const res = useResource(`h-gov:${projectId}`, (signal) => api.harness.governance(projectId, signal), {
    projectId,
    kinds: ['h-task', 'h-approval', 'setup'],
  });
  const claims = useResource(`h-claims:${projectId}`, (signal) => api.harness.claims(projectId, signal), {
    projectId,
    kinds: ['h-task', 'h-approval', 'h-run', 'experiment', 'setup'],
    delay: 400,
  });
  const loop = useLoop(projectId);
  const [open, setOpen] = useState(false);
  const release = async (claim: string) => {
    try {
      const next = await api.harness.loop.release(projectId, claim);
      loop.mutate(() => next);
      toast(`주장 ${claim}의 작업을 다시 시작합니다.`, 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };
  const g = res.data;
  const core = g?.present === true ? coreOf(g, question) : null;
  return (
    <section className="card" aria-labelledby="ov-dir-h">
      <h2 className="card-h" id="ov-dir-h">
        <span className="ic">
          <Target size={14} />
        </span>
        연구 방향
        <span className="sp" />
        {core === null ? null : (
          <>
            <button type="button" className="btn sm ghost" onClick={() => setOpen(true)}>
              기준 문서
            </button>
            <AppLink href="/?view=paper" className="btn sm ghost">
              원고
            </AppLink>
            <AppLink href="/?view=map" className="btn sm">
              연구 지도
            </AppLink>
          </>
        )}
      </h2>
      {g === null ? (
        res.error === null ? (
          <Skeleton lines={3} />
        ) : (
          <div className="form-err">{res.error}</div>
        )
      ) : core === null ? (
        <Empty small title="기준 문서가 없습니다">
          <p>핵심 주장, 범위, 판정 기준을 정하면 에이전트가 연구를 이어 갑니다.</p>
          <AppLink href={hrefOf('start')} className="btn sm">
            연구 방향 정하기
          </AppLink>
        </Empty>
      ) : (
        <>
          <p className="tm-core">{core}</p>
          <ul className="tm-claims">
            {(claims.data ?? []).map((c) => (
              <Claim key={c.id} c={c} held={loop.data?.heldClaims.includes(c.id) === true} onRelease={() => void release(c.id)} />
            ))}
          </ul>
          {claims.error === null ? null : <div className="form-err">{claims.error}</div>}
        </>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="기준 문서" wide>
        {g === null ? null : <Governance g={g} />}
      </Modal>
    </section>
  );
}

/** 하위 주장 한 줄: 처지, 근거 수와 검증된 수, 비어 있는 것. */
function Claim({ c, held, onRelease }: { readonly c: ClaimStatus; readonly held: boolean; readonly onRelease: () => void }) {
  return (
    <li>
      <b>{c.id}</b>
      <div className="tm-claim-b">
        <span>{c.title}</span>
        <span className="tm-claim-n">
          {claimNotes(c).map((n) => (
            <span key={n.text} className={n.warn ? 'tm-claim-w' : undefined}>
              {n.text}
            </span>
          ))}
        </span>
        {held ? (
          <span className="tm-claim-n">
            <span>새 작업을 멈춘 주장입니다.</span>
            <button type="button" className="btn xs" onClick={onRelease}>
              다시 시작
            </button>
          </span>
        ) : null}
      </div>
      <CheckBadge label={CLAIM_STANDING_LABELS[c.standing]} tone={claimTone(c)} />
    </li>
  );
}
