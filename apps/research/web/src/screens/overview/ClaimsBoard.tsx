import { CLAIM_STANDING_LABELS, type ClaimStatus } from '@api/harness.ts';
import { STANDING_LABELS } from '@api/research.ts';
import type { ClaimCheckItem } from '@api/views.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { hrefOf } from '../../lib/router.ts';
import { app, useActiveOf } from '../../lib/store.ts';
import { AppLink, Empty, Skeleton } from '../../ui/bits.tsx';
import { ChevronRight, Refresh, Target } from '../../ui/icons.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { CheckBadge } from '../../ui/team.tsx';
import { toast } from '../../ui/toast.tsx';
import { checkNote, countTexts } from './claim-check.ts';
import { claimNotes, claimTone, coreOf } from './claim-status.ts';
import { ClaimBody, HandModal } from './ClaimCheck.tsx';
import { BOARD_PICKS, type BoardPick, type BoardRow, boardRows, pickRows } from './claims-board.ts';
import { Governance } from './Governance.tsx';
import { useLoop } from './LoopCard.tsx';

/**
 * 「주장별 현황」: 핵심 주장과, 주장마다 한 줄(우리 근거, 선행연구, 다음 제안). 줄을 누르면 방향 점검의 판단과 제안이 펼쳐진다.
 * 제안은 사람이 눌러야 실험이나 작업으로 이어진다. 기준 문서가 없으면 만드는 길을 보인다.
 */
export function ClaimsBoard({
  projectId,
  question,
  missing,
}: {
  readonly projectId: number;
  readonly question: string | null;
  readonly missing: boolean;
}) {
  const gov = useResource(`h-gov:${projectId}`, (signal) => api.harness.governance(projectId, signal), {
    projectId,
    kinds: ['h-task', 'h-approval', 'setup'],
  });
  const claims = useResource(`h-claims:${projectId}`, (signal) => api.harness.claims(projectId, signal), {
    projectId,
    kinds: ['h-task', 'h-approval', 'h-run', 'experiment', 'setup'],
    delay: 400,
  });
  const check = useResource(`claim-check:${projectId}`, (signal) => api.claimCheck(projectId, signal), {
    projectId,
    kinds: ['claim-check', 'comparison', 'reference', 'setup', 'h-task'],
    jobKinds: ['CLAIM_CHECK'],
    delay: 400,
  });
  const loop = useLoop(projectId);
  const [picked, setPicked] = useState<BoardPick>('ALL');
  const [doc, setDoc] = useState(false);
  const [handing, setHanding] = useState<ClaimCheckItem | null>(null);

  const release = async (claim: string) => {
    try {
      const next = await api.harness.loop.release(projectId, claim);
      loop.mutate(() => next);
      toast(`주장 ${claim}의 작업을 다시 시작합니다.`, 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };

  const g = gov.data;
  const governed = g?.present === true;
  // 비교한 문헌이 없으면 점검할 것이 없다
  const v = check.data !== null && check.data.compared > 0 ? check.data : null;
  const rows = boardRows(governed ? (claims.data ?? []) : [], v?.items ?? []);
  const errors = [gov.error, claims.error, check.error].filter((e) => e !== null);
  const loading = [gov, claims, check].some((r) => r.data === null && r.error === null);
  const shown = pickRows(rows, picked);
  return (
    <section className="card" aria-labelledby="ov-claims-h">
      <h2 className="card-h" id="ov-claims-h">
        <span className="ic">
          <Target size={14} />
        </span>
        주장별 현황
        <span className="sp" />
        {governed ? (
          <button type="button" className="btn sm ghost" onClick={() => setDoc(true)}>
            기준 문서
          </button>
        ) : null}
        {v === null ? null : <CheckButton projectId={projectId} again={v.checkedAt !== null} missing={missing} />}
      </h2>
      {errors.map((e) => (
        <div key={e} className="form-err">
          주장별 현황을 불러오지 못했습니다: {e}
        </div>
      ))}
      {governed ? <p className="cb-core">{coreOf(g, question)}</p> : null}
      {g !== null && !governed ? (
        <Empty small title="기준 문서가 없습니다">
          <p>핵심 주장, 범위, 판정 기준을 정하면 에이전트가 연구를 이어 갑니다.</p>
          <AppLink href={hrefOf('start')} className="btn sm">
            연구 방향 정하기
          </AppLink>
        </Empty>
      ) : null}
      {rows.length === 0 ? (
        loading ? (
          <Skeleton lines={4} />
        ) : null
      ) : (
        <>
          <div className="cb-bar">
            <div className="chips" role="group" aria-label="주장 필터">
              {BOARD_PICKS.map((p) => {
                const n = pickRows(rows, p.id).length;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`chip${picked === p.id ? ' accent' : ''}`}
                    aria-pressed={picked === p.id}
                    disabled={n === 0 && picked !== p.id}
                    onClick={() => setPicked(p.id)}
                  >
                    {p.label} {n}
                  </button>
                );
              })}
            </div>
            {v === null ? null : (
              <span className={`hint${v.stale ? ' clm-stale' : ''}`}>
                {v.checkedAt === null ? '' : `방향 점검 ${ago(v.checkedAt)}. `}
                {checkNote(v)}
              </span>
            )}
          </div>
          <div className="cb-row cb-head" aria-hidden="true">
            <span />
            <span>주장</span>
            <span>우리 근거</span>
            <span>선행연구</span>
            <span>다음 제안</span>
          </div>
          {shown.length === 0 ? <Empty small title="해당하는 주장이 없습니다" /> : null}
          {shown.map((r) => (
            <Row
              key={r.id}
              r={r}
              team={v?.team === true}
              held={loop.data?.heldClaims.includes(r.id) === true}
              onRelease={() => void release(r.id)}
              onHand={setHanding}
            />
          ))}
        </>
      )}
      {handing === null ? null : <HandModal projectId={projectId} item={handing} onClose={() => setHanding(null)} />}
      <Modal open={doc} onClose={() => setDoc(false)} title="기준 문서" wide>
        {g === null ? null : <Governance g={g} />}
      </Modal>
    </section>
  );
}

function CheckButton({ projectId, again, missing }: { readonly projectId: number; readonly again: boolean; readonly missing: boolean }) {
  const running = useActiveOf(projectId, ['CLAIM_CHECK'])[0];
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      await api.submit.claimCheck(projectId);
      void app.loadActive();
      toast('방향 점검을 요청했습니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  const on = busy || running !== undefined;
  const label =
    running === undefined ? (again ? '방향 다시 점검' : '방향 점검') : running.status === 'RUNNING' ? '방향 점검 중' : '방향 점검 대기 중';
  return (
    <button type="button" className="btn sm" disabled={on || missing} onClick={() => void start()}>
      {on ? <span className="spin" aria-hidden="true" /> : <Refresh size={13} />}
      {label}
    </button>
  );
}

function Row({
  r,
  team,
  held,
  onRelease,
  onHand,
}: {
  readonly r: BoardRow;
  readonly team: boolean;
  readonly held: boolean;
  readonly onRelease: () => void;
  readonly onHand: (i: ClaimCheckItem) => void;
}) {
  const proposal = r.check?.assessment?.proposal ?? null;
  return (
    <details className="cb-item">
      <summary className="cb-row">
        <b>{r.id}</b>
        <span className="cb-t">
          {r.title}
          {held ? <span className="badge wait">멈춤</span> : null}
        </span>
        <span className="cb-c">{r.status === null ? <span className="muted">-</span> : <Ours c={r.status} />}</span>
        <span className="cb-c">{r.check === null ? <span className="muted">비교 전</span> : <Prior i={r.check} />}</span>
        <span className="cb-p">{proposal === null ? <span className="muted">없음</span> : proposal.title}</span>
        <ChevronRight size={14} />
      </summary>
      <div className="cb-body">
        {held ? (
          <p className="row">
            새 작업을 멈춘 주장입니다.
            <button type="button" className="btn xs" onClick={onRelease}>
              다시 시작
            </button>
          </p>
        ) : null}
        <ClaimBody i={r.check} team={team} onHand={onHand} />
      </div>
    </details>
  );
}

function Ours({ c }: { readonly c: ClaimStatus }) {
  return (
    <>
      <CheckBadge label={CLAIM_STANDING_LABELS[c.standing]} tone={claimTone(c)} />
      {claimNotes(c).map((n) => (
        <small key={n.text} className={n.warn ? 'tm-claim-w' : undefined}>
          {n.text}
        </small>
      ))}
    </>
  );
}

function Prior({ i }: { readonly i: ClaimCheckItem }) {
  const counts = countTexts(i.counts);
  const a = i.assessment;
  return (
    <>
      {a === null ? null : a.unfounded ? (
        <span className="chip sm" title={`지난 판단은 「${STANDING_LABELS[a.standing]}」이지만, 받치던 기록이 남아 있지 않습니다.`}>
          다시 점검 필요
        </span>
      ) : (
        <span className={`chip sm st-${a.standing.toLowerCase()}`}>{STANDING_LABELS[a.standing]}</span>
      )}
      <small>{counts.length === 0 ? '이어진 선행연구 없음' : counts.map((c) => c.text).join(', ')}</small>
    </>
  );
}
