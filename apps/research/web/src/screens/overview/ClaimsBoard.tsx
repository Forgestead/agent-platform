import { CLAIM_STANDING_LABELS, type ClaimStatus } from '@api/harness.ts';
import { STANDING_LABELS } from '@api/research.ts';
import type { MapClaim, ResearchMap } from '@api/study.ts';
import type { ClaimCheckItem } from '@api/views.ts';
import { useEffect, useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { hrefOf } from '../../lib/router.ts';
import { AppLink, Empty, Skeleton } from '../../ui/bits.tsx';
import { ChevronRight } from '../../ui/icons.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { CheckBadge } from '../../ui/team.tsx';
import { toast } from '../../ui/toast.tsx';
import { ClaimParts } from '../study/ClaimParts.tsx';
import { CheckButton } from './CheckButton.tsx';
import { checkNote, countTexts } from './claim-check.ts';
import { claimNotes, claimTone, coreOf } from './claim-status.ts';
import { ClaimBody, HandModal, NameModal } from './ClaimCheck.tsx';
import { BOARD_PICKS, type BoardPick, type BoardRow, boardRows, pickRows } from './claims-board.ts';
import { Governance } from './Governance.tsx';
import { useLoop } from './LoopCard.tsx';
import { useClaimCheck } from './use-claims.ts';

/**
 * 연구 지도의 주장 표: 핵심 주장과, 주장마다 한 줄(우리 근거, 선행연구, 다음 제안). 줄을 누르면 방향 점검의 판단과 제안, 판정 기준,
 * 근거, 작업, 결정이 펼쳐진다. 제안은 사람이 눌러야 실험이나 작업으로 이어진다. 기준 문서가 없으면 만드는 길을 보인다.
 */
export function ClaimsBoard({
  projectId,
  map,
  focus,
  missing,
}: {
  readonly projectId: number;
  readonly map: ResearchMap;
  /** 펴 둘 주장(첫 화면에서 누른 것). */
  readonly focus: string | null;
  readonly missing: boolean;
}) {
  const gov = useResource(`h-gov:${projectId}`, (signal) => api.harness.governance(projectId, signal), {
    projectId,
    kinds: ['h-task', 'h-approval', 'setup'],
  });
  const check = useClaimCheck(projectId);
  const loop = useLoop(projectId);
  const [picked, setPicked] = useState<BoardPick>('ALL');
  const [doc, setDoc] = useState(false);
  const [handing, setHanding] = useState<ClaimCheckItem | null>(null);
  const [naming, setNaming] = useState<ClaimCheckItem | null>(null);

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
  const rows = boardRows(map.claims, v?.items ?? []);
  const errors = [gov.error, check.error].filter((e) => e !== null);
  const loading = [gov, check].some((r) => r.data === null && r.error === null);
  const shown = pickRows(rows, picked);
  return (
    <section className="card" aria-labelledby="ov-claims-h">
      <h2 className="card-h" id="ov-claims-h">
        주장과 근거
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
          주장의 근거를 불러오지 못했습니다: {e}
        </div>
      ))}
      {governed ? <p className="cb-core">{coreOf(g, null)}</p> : null}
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
        ) : governed ? (
          <Empty small title="아직 하위 주장이 없습니다" />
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
              m={map.claims.find((c) => c.id === r.id) ?? null}
              open={focus === r.id}
              team={v?.team === true}
              held={loop.data?.heldClaims.includes(r.id) === true}
              onRelease={() => void release(r.id)}
              onHand={setHanding}
              onName={setNaming}
            />
          ))}
        </>
      )}
      {naming === null ? null : (
        <NameModal projectId={projectId} item={naming} onSaved={(next) => check.mutate(() => next)} onClose={() => setNaming(null)} />
      )}
      {handing === null ? null : <HandModal projectId={projectId} item={handing} onClose={() => setHanding(null)} />}
      <Modal open={doc} onClose={() => setDoc(false)} title="기준 문서" wide>
        {g === null ? null : <Governance g={g} />}
      </Modal>
    </section>
  );
}

function Row({
  r,
  m,
  open,
  team,
  held,
  onRelease,
  onHand,
  onName,
}: {
  readonly r: BoardRow;
  readonly m: MapClaim | null;
  readonly open: boolean;
  readonly team: boolean;
  readonly held: boolean;
  readonly onRelease: () => void;
  readonly onHand: (i: ClaimCheckItem) => void;
  readonly onName: (i: ClaimCheckItem) => void;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (open && ref.current !== null) {
      ref.current.open = true;
      ref.current.scrollIntoView({ block: 'start' });
    }
  }, [open]);
  const check = r.check;
  const name = check?.name ?? null;
  const proposal = r.check?.assessment?.proposal ?? null;
  return (
    <details className="cb-item" ref={ref}>
      <summary className="cb-row">
        <b>{r.id}</b>
        <span className="cb-t">
          {name === null ? r.title : name.name}
          {held ? <span className="badge wait">멈춤</span> : null}
          {name === null || name.meaning === '' ? null : <small>{name.meaning}</small>}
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
        {name === null || check === null ? null : (
          <p className="cb-full">
            <b>주장 원문</b> {r.title}{' '}
            <button type="button" className="btn xs ghost" onClick={() => onName(check)}>
              이름 수정
            </button>
          </p>
        )}
        <ClaimBody i={r.check} team={team} onHand={onHand} />
        {m === null ? null : <ClaimParts c={m} />}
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
