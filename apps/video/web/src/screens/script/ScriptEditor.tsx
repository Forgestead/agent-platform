import { SCRIPT_EDIT_LIMITS } from '@api/limits.ts';
import { CHARS_PER_SECOND } from '@api/reading.ts';
import type { ScriptData } from '@api/stage-data.ts';
import type { VersionView } from '@api/types.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { seconds } from '../../lib/format.ts';
import { draftsOf, editCheck, previewOf, type SectionDraft } from '../../lib/script-edit.ts';
import { Alert } from '../../ui/icons.tsx';
import { toast, toastError } from '../../ui/toast.tsx';

/**
 * 대본 직접 고치기: 구성마다 내레이션, 화면 글, 배정한 초를 고친다. 구성의 이름, 차례, 개수(틀)는 그대로다.
 * 저장하면 새 판(검토 대기)이 생기고, 승인한 판을 고쳤으면 장면 판은 낡음이 된다(서버가 정한다).
 */
export function ScriptEditor(props: {
  readonly projectId: number;
  readonly version: VersionView;
  readonly data: ScriptData;
  readonly onDone: () => void;
}) {
  const { data } = props;
  const rate = data.charsPerSec ?? CHARS_PER_SECOND;
  const [drafts, setDrafts] = useState<Record<string, SectionDraft>>(() => draftsOf(data.sections));
  const [busy, setBusy] = useState(false);
  const check = editCheck(data.sections, drafts);
  const set = (id: string, patch: Partial<SectionDraft>) => setDrafts((d) => ({ ...d, [id]: { ...d[id]!, ...patch } }));

  const save = async () => {
    if (!check.ok) {
      return;
    }
    setBusy(true);
    try {
      const r = await api.editScript(props.projectId, props.version.id, check.sections);
      toast(`수정한 대본을 새 버전(v${r.version})으로 저장했습니다. 검토한 뒤 승인하세요.`, 'ok');
      props.onDone();
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sedit">
      <div className="callout info">
        <span style={{ flex: 1 }}>
          구성의 틀(이름, 순서)은 그대로 두고 내레이션, 화면 텍스트, 초만 수정합니다. 저장하면 v{props.version.version + 1}(검토 대기)이
          생깁니다.
          {props.version.status === 'APPROVED' && ' 승인한 버전을 수정하므로 장면도 업데이트가 필요해집니다.'}
        </span>
      </div>
      {data.sections.map((s, i) => {
        const d = drafts[s.id]!;
        const p = previewOf(s, d, rate);
        return (
          <fieldset key={s.id} className={`secard${p.changed ? ' changed' : ''}`}>
            <legend>
              {i + 1}. {s.name} <span className="badge gray">{s.id}</span>
              {p.changed && <span className="badge info">수정됨</span>}
            </legend>
            <label className="field">
              <span>내레이션</span>
              <textarea
                className="in"
                rows={4}
                value={d.narration}
                maxLength={SCRIPT_EDIT_LIMITS.narrationMax}
                onChange={(e) => set(s.id, { narration: e.target.value })}
              />
            </label>
            <label className="field">
              <span>화면 텍스트</span>
              <textarea
                className="in"
                rows={2}
                value={d.onScreenText}
                maxLength={SCRIPT_EDIT_LIMITS.onScreenTextMax}
                onChange={(e) => set(s.id, { onScreenText: e.target.value })}
              />
            </label>
            <div className="row secs">
              <label className="field">
                <span>배정한 초</span>
                <input
                  className="in"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={SCRIPT_EDIT_LIMITS.secondsMax}
                  step={1}
                  value={d.seconds}
                  onChange={(e) => set(s.id, { seconds: e.target.value })}
                />
              </label>
              <span className="hint" aria-live="polite">
                읽는 시간 {seconds(p.readingSec)}
                {p.seconds !== null && ` / ${seconds(p.seconds)}`}
                {p.overflow && (
                  <span className="ov">
                    {' '}
                    <Alert /> 넘침
                  </span>
                )}
              </span>
            </div>
          </fieldset>
        );
      })}
      <div className="row sebar">
        <span className="hint" style={{ flex: 1 }}>
          {check.ok ? `바뀐 구성 ${check.changed}개` : check.reason}
        </span>
        <button type="button" className="btn" onClick={props.onDone} disabled={busy}>
          취소
        </button>
        <button
          type="button"
          className="btn primary"
          onClick={() => void save()}
          disabled={busy || !check.ok}
          title={check.ok ? '수정한 대본을 새 버전으로 저장합니다' : check.reason}
        >
          새 버전으로 저장
        </button>
      </div>
    </div>
  );
}
