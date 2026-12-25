import { type Stage, STAGE_LABELS, STAGES } from '@api/research.ts';
import type { ProjectView } from '@api/views.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useFlash } from '../../lib/flash.ts';
import { app } from '../../lib/store.ts';
import { openDialog } from '../../shell/dialogs.ts';
import { AppLink } from '../../ui/bits.tsx';
import { Check } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { STAGE_HREFS, STAGE_PLACES } from './stage-links.ts';

/** 단계 진행 바(9단계): 누르면 그 단계의 화면으로 간다. 지금 단계는 오른쪽의 칸에서 바꾼다(Claude 도 `set_stage` 로 바꾼다). */
export function StageBar({ project }: { readonly project: ProjectView }) {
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
    <nav className={`card stagebar${flashOn ? ' flash' : ''}`} aria-label="연구 단계">
      <div className="sb-h">
        <span>연구 단계</span>
        <label className="hint sb-now">
          지금 단계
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
      </div>
      <ol className="sb-list">
        {STAGES.map((s, i) => {
          const state = i < cur ? 'done' : i === cur ? 'cur' : 'next';
          const href = STAGE_HREFS[s];
          const inner = (
            <>
              <span className="sb-n" aria-hidden="true">
                {i < cur ? <Check size={12} /> : i + 1}
              </span>
              <span className="sb-l">{STAGE_LABELS[s]}</span>
              <span className="sr-only">
                {i === cur ? '(지금 단계) ' : i < cur ? '(지남) ' : ''}
                {STAGE_PLACES[s]}
              </span>
            </>
          );
          return (
            <li key={s} className={`sb-step ${state}`} title={STAGE_PLACES[s]}>
              {href === null ? (
                <button type="button" className="sb-go" onClick={() => openDialog('research-md')}>
                  {inner}
                </button>
              ) : (
                <AppLink href={href} className="sb-go">
                  {inner}
                </AppLink>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
