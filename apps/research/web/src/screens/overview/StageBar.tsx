import { type Stage, STAGE_LABELS, STAGES } from '@api/research.ts';
import type { ProjectView } from '@api/views.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useFlash } from '../../lib/flash.ts';
import { app } from '../../lib/store.ts';
import { openDialog } from '../../shell/dialogs.ts';
import { AppLink } from '../../ui/bits.tsx';
import { toast } from '../../ui/toast.tsx';
import { STAGE_HREFS, STAGE_PLACES } from './stage-links.ts';
import type { StageNumber } from './stage-numbers.ts';

/**
 * 연구 과정(9단계)과 지금 단계의 숫자. 단계를 누르면 그 화면으로 가고, 결정이 기다리는 단계에는 수를 붙인다. 지금 단계는 오른쪽의
 * 칸에서 바꾼다(Claude 도 `set_stage` 로 바꾼다).
 */
export function StageBar({
  project,
  waiting,
  numbers,
}: {
  readonly project: ProjectView;
  readonly waiting: ReadonlyMap<Stage, number>;
  readonly numbers: readonly StageNumber[];
}) {
  const [busy, setBusy] = useState(false);
  const flashOn = useFlash(['stage']);
  const cur = STAGES.indexOf(project.stage);

  const change = async (s: Stage) => {
    setBusy(true);
    try {
      app.putProject(await api.projects.setStage(project.id, s));
      toast(`연구 단계를 바꿨습니다: 「${STAGE_LABELS[s]}」`, 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`card${flashOn ? ' flash' : ''}`} aria-labelledby="ov-stage-h">
      <h2 className="card-h" id="ov-stage-h">
        연구 과정
        <span className="sub">
          {STAGES.length}단계 중 {cur + 1}단계
        </span>
        <span className="sp" />
        <label className="sp-now">
          <span className="sr-only">지금 단계</span>
          <select
            className="in sm"
            value={project.stage}
            disabled={busy || project.closed !== null}
            onChange={(e) => void change(e.target.value as Stage)}
          >
            {STAGES.map((s, i) => (
              <option key={s} value={s}>
                {i + 1}. {STAGE_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
      </h2>
      <ol className={`sp-list${waiting.size === 0 ? '' : ' pad'}`}>
        {STAGES.map((s, i) => {
          const state = i < cur ? 'done' : i === cur ? 'cur' : 'next';
          const href = STAGE_HREFS[s];
          const asks = waiting.get(s) ?? 0;
          const inner = (
            <>
              {asks === 0 ? null : <span className="sp-ask">결정 {asks}</span>}
              <span className="sp-l">{STAGE_LABELS[s]}</span>
              <span className="sr-only">
                {i === cur ? '(지금 단계) ' : i < cur ? '(지남) ' : ''}
                {STAGE_PLACES[s]}
              </span>
            </>
          );
          return (
            <li key={s} className={`${state}${asks === 0 ? '' : ' ask'}`} title={STAGE_PLACES[s]}>
              {href === null ? (
                <button type="button" onClick={() => openDialog('research-md')}>
                  {inner}
                </button>
              ) : (
                <AppLink href={href}>{inner}</AppLink>
              )}
            </li>
          );
        })}
      </ol>
      <ul className="sp-nums" aria-label="지금 단계의 숫자">
        {numbers.map((n) => (
          <li key={n.label}>
            <AppLink href={n.href}>
              <b>
                {n.value}
                {n.unit === '' ? null : <small> {n.unit}</small>}
              </b>
              {n.label}
              {n.done === null ? null : (
                <span className="sp-meter" aria-hidden="true">
                  <span style={{ width: `${Math.round(n.done * 100)}%` }} />
                </span>
              )}
            </AppLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
