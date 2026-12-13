import { type Stage, STAGE_LABELS, STAGES } from '@api/research.ts';
import type { ProjectView } from '@api/views.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useFlash } from '../../lib/flash.ts';
import { app } from '../../lib/store.ts';
import { Check } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';

/** 단계 진행 바(7단계): 지난 단계는 체크, 지금 단계 강조. 눌러서 바꾼다(Claude 도 `set_stage` 로 바꾼다). */
export function StageBar({ project }: { readonly project: ProjectView }) {
  const [busy, setBusy] = useState<Stage | null>(null);
  const flashOn = useFlash(['stage']);
  const cur = STAGES.indexOf(project.stage);

  const pick = async (s: Stage) => {
    if (s === project.stage || busy !== null) {
      return;
    }
    setBusy(s);
    try {
      app.putProject(await api.projects.setStage(project.id, s));
      toast(`연구 단계를 바꿨습니다: 「${STAGE_LABELS[s]}」`, 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(null);
    }
  };

  return (
    <nav className={`card stagebar${flashOn ? ' flash' : ''}`} aria-label="연구 단계">
      <div className="sb-h">
        <span>연구 단계</span>
        <span className="hint">
          {cur + 1}/{STAGES.length} · 눌러서 바꾸기
        </span>
      </div>
      <ol className="sb-list">
        {STAGES.map((s, i) => {
          const state = i < cur ? 'done' : i === cur ? 'cur' : 'next';
          return (
            <li key={s} className={`sb-step ${state}`}>
              <button
                type="button"
                aria-current={i === cur ? 'step' : undefined}
                aria-label={`${i + 1}단계 ${STAGE_LABELS[s]}${i === cur ? '(지금 단계)' : i < cur ? '(지남)' : ''}`}
                onClick={() => void pick(s)}
                disabled={busy !== null}
              >
                <span className="sb-n" aria-hidden="true">
                  {busy === s ? <span className="spin" /> : i < cur ? <Check size={12} /> : i + 1}
                </span>
                <span className="sb-l">{STAGE_LABELS[s]}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
