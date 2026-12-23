import type { ProjectSummary, StageView, VersionView } from '@api/types.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { drafts, feedbackDrafts } from '../../review/review-context.tsx';
import { confirmAsk } from '../../ui/confirm.tsx';
import { toast, toastError } from '../../ui/toast.tsx';
import { redoFeedback, settingsNoticeOf, staleWarning } from './settings-notice.ts';

/**
 * 기획 화면의 알림 줄: 이 판을 만든 뒤 프로젝트의 분류나 목표 길이가 바뀌어 판과 어긋났다.
 * 「지금 설정에 맞춰 다시 하기」는 이미 있는 피드백 -> 다시 하기 흐름으로 미리 채운 글(과 검토 막대의 초안)을 보낸다.
 * 대본, 장면에 판이 있으면 낡게 된다고 먼저 묻는다. 보낼 수 있는지는 검토 막대와 같이 `StageView.actions.feedback` 을 쓴다.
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
    // 뒤 단계(대본, 장면)에 판이 있으면 새 기획 판이 그것들을 낡게 한다. 한 번 묻는다
    const warning = staleWarning(project.stages);
    if (warning !== null && !(await confirmAsk('지금 설정에 맞춰 다시 하기', warning, '다시 하기'))) {
      return;
    }
    // 검토 막대에 써 둔 초안(전체 글, 항목 코멘트)도 함께 보내고 비운다(검토 막대의 「피드백 보내기」와 같다)
    const { text, comments } = redoFeedback(notice, feedbackDrafts.get(version.id), drafts.list(version.id));
    setBusy(true);
    try {
      await api.feedback(view.projectId, view.stage, version.id, text, comments);
      drafts.clear(version.id);
      feedbackDrafts.set(version.id, '');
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
