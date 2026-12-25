import type { ScriptData } from '@api/stage-data.ts';
import type { StageView, VersionView } from '@api/types.ts';

import { api } from '../../lib/api.ts';
import { aboutProject, useLoad } from '../../lib/use-load.ts';
import { CheckBody } from '../../review/CheckCard.tsx';
import { drafts, feedbackDrafts } from '../../review/review-context.tsx';
import { toast, toastError } from '../../ui/toast.tsx';

/** 대본 버전의 내용 검증과 자동 검증 설정. 지적을 반영하면 쓰던 피드백과 함께 보낸다. */
export function ScriptCheck({ view, version }: { readonly view: StageView; readonly version: VersionView }) {
  const { projectId } = view;
  const settings = useLoad(`lecture:${projectId}`, () => api.lecture(projectId), aboutProject(projectId)).data?.settings;
  const current = version.id === view.currentId;
  const sections = (version.data as ScriptData).sections;
  const fix = async (picked: readonly number[]) => {
    await api.fixScript(projectId, version.id, picked, feedbackDrafts.get(version.id), drafts.list(version.id));
    drafts.clear(version.id);
    feedbackDrafts.set(version.id, '');
    toast('지적을 반영해 대본 새 버전을 만드는 중입니다.', 'ok');
  };
  if (!current && version.check === null) {
    return null;
  }
  return (
    <section className="card chk-card">
      <CheckBody
        key={version.check?.id ?? 0}
        check={version.check}
        nameOf={(id) => sections.find((s) => s.id === id)?.name ?? id}
        actions={{
          start: current && view.activeJob === null ? () => api.checkScript(projectId, version.id) : null,
          fix: current && view.actions.feedback === null ? fix : null,
        }}
      />
      {current && settings !== undefined && (
        <label className="row lec-toggle">
          <span className="sw">
            <input
              type="checkbox"
              checked={settings.checkContent}
              onChange={(e) => void api.lectureSettings(projectId, { checkContent: e.target.checked }).catch(toastError)}
            />
            <i />
          </span>
          <span className="hint">대본이 나오면 자동으로 검증합니다</span>
        </label>
      )}
    </section>
  );
}
