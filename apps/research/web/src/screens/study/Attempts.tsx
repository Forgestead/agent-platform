import { CLAIM_STANDING_LABELS } from '@api/harness.ts';
import type { AttemptView } from '@api/study.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { MetricPanel } from '../../charts/MetricPanel.tsx';
import { api } from '../../lib/api.ts';
import { claimsText, claimText } from '../../lib/claim-names.ts';
import { shortDate } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { navigate, onLink } from '../../lib/router.ts';
import { AppLink, Empty, Skeleton } from '../../ui/bits.tsx';
import { ClaimTag } from '../../ui/claims.tsx';
import { useClaimNames } from '../overview/use-claims.ts';
import { useOverview } from '../overview/use-overview.ts';
import { attemptHref, attemptRows, attemptsText, dayTicks, RESULT_LABELS, STEP } from './study.ts';

const ROW = 44;
const TOP = 26;
const PAD = 18;
const R = 6;

/** 실험 시도: 주장마다 한 줄에 시도한 차례대로 점 하나. 모양은 목적(판정, 탐색), 색과 채움은 결과. 실패도 뺀 것 없이 보인다. */
export function Attempts({ projectId }: { readonly projectId: number }) {
  const [on, setOn] = useState<AttemptView | null>(null);
  const res = useResource(`h-attempts:${projectId}`, (signal) => api.harness.attempts(projectId, signal), {
    projectId,
    kinds: ['h-run', 'h-task', 'experiment', 'setup'],
    delay: 400,
  });
  const names = useClaimNames(projectId);
  const metrics = useOverview(projectId).data?.metrics ?? null;
  const d = res.data;
  if (d === null) {
    return res.error === null ? <Skeleton lines={6} /> : <div className="form-err">{res.error}</div>;
  }
  if (d.items.length === 0) {
    return (
      <Empty title="아직 시도한 실험이 없습니다">
        <p>실험을 실행하면 성공과 실패를 가리지 않고 시도한 순서대로 여기에 남습니다.</p>
      </Empty>
    );
  }
  const rows = attemptRows(d);
  const width = PAD * 2 + Math.max(0, d.items.length - 1) * STEP;
  const height = TOP + rows.length * ROW;
  const cx = (x: number) => PAD + x * STEP;
  return (
    <>
      <section className="card" aria-labelledby="sd-att-h">
        <h1 className="card-h" id="sd-att-h">
          실험 시도
        </h1>
        <p className="tm-note">{attemptsText(d.items)}</p>
        <ul className="sd-key" aria-label="범례">
          <li>
            <Key judge result="done" /> 판정용
          </li>
          <li>
            <Key judge={false} result="done" /> 탐색용
          </li>
          {(['verified', 'done', 'failed', 'open'] as const).map((r) => (
            <li key={r}>
              <Key judge result={r} /> {RESULT_LABELS[r]}
            </li>
          ))}
        </ul>
        <div className="sd-att">
          <ul className="sd-att-l" style={{ paddingTop: TOP }}>
            {rows.map((r) => {
              const claim = d.claims.find((c) => c.id === r.id);
              return (
                <li key={r.id} style={{ height: ROW }} title={r.title}>
                  <ClaimTag names={names} id={r.id} />
                  <span>{claim === undefined ? '연결 없음' : CLAIM_STANDING_LABELS[claim.standing]}</span>
                </li>
              );
            })}
          </ul>
          <div className="sd-att-s">
            <svg width={width} height={height} role="group" aria-label="시도한 순서">
              {rows.map((r, i) => (
                <line key={r.id} className="mc-grid" x1={0} x2={width} y1={TOP + ROW * (i + 0.5)} y2={TOP + ROW * (i + 0.5)} />
              ))}
              {dayTicks(d.items).map((t) => (
                <text key={t.x} className="mc-tick" x={cx(t.x) - R} y={14}>
                  {shortDate(t.at)}
                </text>
              ))}
              {rows.map((r, i) =>
                r.dots.map(({ x, a }) => (
                  <a
                    key={a.key}
                    href={appUrl(attemptHref(a))}
                    className="sd-hit"
                    aria-label={`${claimText(names, r.id)} ${a.title}: ${a.label}`}
                    onClick={(e) => onLink(e)}
                    onMouseEnter={() => setOn(a)}
                    onFocus={() => setOn(a)}
                  >
                    <g transform={`translate(${cx(x)} ${TOP + ROW * (i + 0.5)})`}>
                      <rect className="sd-hit-a" x={-STEP / 2} y={-ROW / 2} width={STEP} height={ROW} />
                      <Mark judge={a.judge} result={a.result} />
                    </g>
                  </a>
                )),
              )}
            </svg>
          </div>
        </div>
        <p className="sd-on" aria-live="polite">
          {on === null ? (
            <span className="muted">점에 마우스를 올리면 내용이, 누르면 실험이 열립니다.</span>
          ) : (
            <>
              <b>{on.title}</b> {on.label}
              {on.disturbed ? ', 측정 중 방해 있음' : ''} <span className="hint">{shortDate(on.at, undefined, true)}</span>
            </>
          )}
        </p>
      </section>
      {metrics === null || metrics.names.length === 0 ? null : (
        <section className="card" aria-labelledby="sd-metric-h">
          <h2 className="card-h" id="sd-metric-h">
            실험 지표
          </h2>
          <MetricPanel
            projectId={projectId}
            experiments={metrics.experiments}
            names={metrics.names}
            onPick={(id) => navigate(`/experiments?id=${id}`)}
            emptyHint=""
          />
        </section>
      )}
      <details className="card fold">
        <summary>표로 보기</summary>
        <div className="fold-body tscroll">
          <table className="tbl">
            <thead>
              <tr>
                <th>시각</th>
                <th>실험</th>
                <th>주장</th>
                <th>결과</th>
              </tr>
            </thead>
            <tbody>
              {[...d.items].reverse().map((a) => (
                <tr key={a.key}>
                  <td>{shortDate(a.at, undefined, true)}</td>
                  <td>
                    <AppLink href={attemptHref(a)}>{a.title}</AppLink>
                  </td>
                  <td>{claimsText(names, a.claims) || '없음'}</td>
                  <td>
                    {a.label}
                    {a.disturbed ? ', 측정 중 방해 있음' : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}

function Mark({ judge, result }: { readonly judge: boolean; readonly result: AttemptView['result'] }) {
  const cls = `sd-dot r-${result}`;
  return judge ? (
    <circle className={cls} r={R} />
  ) : (
    <rect className={cls} x={-R + 1} y={-R + 1} width={R * 2 - 2} height={R * 2 - 2} transform="rotate(45)" />
  );
}

function Key(p: { readonly judge: boolean; readonly result: AttemptView['result'] }) {
  return (
    <svg width={18} height={18} viewBox="-9 -9 18 18" aria-hidden="true">
      <Mark {...p} />
    </svg>
  );
}
