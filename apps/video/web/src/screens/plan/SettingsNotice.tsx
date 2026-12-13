import type { ProjectSummary, StageView, VersionView } from '@api/types.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { toast, toastError } from '../../ui/toast.tsx';
import { settingsNoticeOf } from './settings-notice.ts';

/**
 * 기획 화면의 알림 줄: 이 판을 만든 뒤 프로젝트의 분류나 목표 길이가 바뀌어 판과 어긋났다.
 * 「지금 설정에 맞춰 다시 하기」는 이미 있는 피드백 -> 다시 하기 흐름으로 미리 채운 글을 보낸다.
 * 보낼 수 있는지는 검토 막대와 같이 `StageView.actions.feedback` 을 그대로 쓴다.
 */
export function SettingsNotice(props: { readonly project: ProjectSummary; readonly view: StageView; readonly version: VersionView }) {
  const { project, view, version } = props;
  const [busy, setBusy] = useState(false);
  const notice = settingsNoticeOf(project, view, version);
  if (notice === null) {
    return null;
  }
  const blocked = view.actions.feedback;
  const redo = async () => {
    setBusy(true);
    try {
      await api.feedback(view.projectId, view.stage, version.id, notice.feedback, []);
      toast('지금 설정에 맞춰 기획 새 판을 만드는 중입니다.', 'ok');
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="callout warn setnote" role="status">
      <span className="tx">
        <b>이 기획은 지금 프로젝트 설정과 다릅니다.</b> {notice.lines.join(' · ')}
      </span>
      <button
        className="btn sm primary"
        onClick={redo}
        disabled={busy || blocked !== null}
        title={blocked ?? '바뀐 설정을 피드백으로 보내 기획 새 판을 만듭니다'}
      >
        지금 설정에 맞춰 다시 하기
      </button>
    </div>
  );
}
