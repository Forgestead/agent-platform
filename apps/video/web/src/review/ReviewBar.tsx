import { type ProjectScreen } from '@api/screens.ts';
import { type ItemKey, type OutputStatus, STAGE_LABELS, type StageName } from '@api/stage-data.ts';
import type { JobView, StageView, VersionView } from '@api/types.ts';
import { useState } from 'react';

import { api } from '../lib/api.ts';
import { ago } from '../lib/format.ts';
import { go } from '../lib/router.ts';
import { confirmAsk } from '../ui/confirm.tsx';
import { Check } from '../ui/icons.tsx';
import { toast, toastError } from '../ui/toast.tsx';
import { compareMode, useCompareMode } from './Compare.tsx';
import { DocMenu } from './DocMenu.tsx';
import { drafts, feedbackDrafts, useDrafts, useFeedbackDraft } from './review-context.tsx';

export const STATUS_VIEW: Readonly<Record<OutputStatus, { readonly cls: string; readonly label: string }>> = {
  DRAFT: { cls: 'wait', label: '검토 대기' },
  APPROVED: { cls: 'ok', label: '승인됨' },
  SUPERSEDED: { cls: 'gray', label: '이전 버전' },
  STALE: { cls: 'err', label: '업데이트 필요(이전 단계 바뀜)' },
};

/** 승인한 뒤 갈 화면. 대본 다음은 제작 방식을 따른다: 직접 촬영이면 장면, 아니면(아직 고르지 않았어도) 제작. */
function nextScreen(stage: StageName, next: JobView | null): ProjectScreen {
  return stage === 'PLAN' ? 'script' : next?.kind === 'SCENES' ? 'scenes' : 'finish';
}

function approvedText(stage: StageName, label: string, next: JobView | null): string {
  if (next !== null) {
    return `${label}을 승인했습니다. ${next.title} 작업을 시작합니다.`;
  }
  return stage === 'SCRIPT'
    ? `${label}을 승인했습니다. 제작 단계에서 제작 방식을 선택하세요.`
    : `${label}을 승인했습니다. 촬영한 뒤 제작 단계에서 완성 파일을 업로드하세요.`;
}

/** 빠진 항목은 지금 판에 없으니 열쇠로 이름을 만든다. */
function removedLabel(key: ItemKey): string {
  const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
  return kind === 'section' ? `구성 ${id}` : kind === 'scene' ? `장면 ${id}` : kind === 'message' ? `핵심 메시지 ${id}` : id;
}

/**
 * 검토 막대(단계 화면 공통, 위에 붙어 있다): 판 고르기, 상태, 앞 판과 바뀐 항목 수, 「문서」 메뉴(보기와 내보내기),
 * 전체 피드백 글 + 항목 코멘트 수, 「피드백 보내기」(새 판), 「승인」(다음 단계 시작).
 */
export function ReviewBar(props: { readonly view: StageView; readonly version: VersionView; readonly onSelect: (id: number) => void }) {
  const { view, version } = props;
  const stage = view.stage;
  const isCurrent = version.id === view.currentId;
  const canFeedback = isCurrent && view.actions.feedback === null;
  const comments = useDrafts(version.id);
  // 전체 피드백 초안. 기획 화면의 「지금 설정에 맞춰 다시 하기」도 보내고 비우므로 저장소 하나를 함께 본다
  const text = useFeedbackDraft(version.id);
  const [busy, setBusy] = useState(false);
  const compare = useCompareMode();
  /** 사람이 피드백 칸을 접거나 편 것(null 이면 아직 손대지 않음: 초안이 있을 때만 편다). */
  const [opened, setOpened] = useState<boolean | null>(null);
  const label = `${STAGE_LABELS[stage]} v${version.version}`;
  const st = STATUS_VIEW[version.status];
  const d = version.diff;
  const canCompare = d.fromVersion !== null && d.changed + d.removed > 0;
  const removed = Object.entries(d.items)
    .filter(([, s]) => s === 'removed')
    .map(([k]) => removedLabel(k));

  const approve = async () => {
    if (
      version.check?.status === 'RUNNING' &&
      !(await confirmAsk('검증이 끝나기 전에 승인할까요?', '내용 검증이 아직 실행 중입니다. 결과는 대본 화면에 남습니다.', '승인', 'plain'))
    ) {
      return;
    }
    setBusy(true);
    try {
      const r = await api.approve(view.projectId, stage, version.id);
      toast(approvedText(stage, label, r.next), 'ok');
      go({ screen: nextScreen(stage, r.next), projectId: view.projectId });
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    setBusy(true);
    try {
      await api.feedback(view.projectId, stage, version.id, text, drafts.list(version.id));
      drafts.clear(version.id);
      feedbackDrafts.set(version.id, '');
      setOpened(null);
      toast(`피드백을 보냈습니다. ${STAGE_LABELS[stage]} 새 버전을 만드는 중입니다.`, 'ok');
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  const empty = text.trim() === '' && comments.size === 0;
  // 피드백 칸은 접어 둔다(막대가 화면을 덜 가린다). 쓰던 글이나 항목 코멘트가 있으면 편 채로 두고, 사람이 접고 편 것이 우선이다
  const hasDraft = !empty;
  const draftCount = comments.size + (text.trim() === '' ? 0 : 1);
  const fbOpen = opened ?? hasDraft;
  const fbId = `fb-${version.id}`;

  return (
    <div className="card rbar" aria-label="검토 막대">
      <div className="rl">
        {/* 단계 이름은 위의 단계 표시와 화면 제목이 이미 말한다 — 여기서는 판부터 */}
        <select
          className="in"
          value={version.id}
          onChange={(e) => props.onSelect(Number(e.target.value))}
          aria-label={`${STAGE_LABELS[stage]} 버전 선택`}
        >
          {view.versions.map((v) => (
            <option key={v.id} value={v.id}>
              v{v.version} · {STATUS_VIEW[v.status].label}
              {v.jobId === null ? ' · 직접 수정함' : ''}
            </option>
          ))}
        </select>
        <span className={`badge ${st.cls}`}>{st.label}</span>
        {version.jobId === null && (
          <span className="badge gray" title="사람이 화면에서 직접 수정한 버전입니다(Claude가 만들지 않았습니다)">
            직접 수정함
          </span>
        )}
        <span className="diffs">
          {d.fromVersion === null ? (
            <span className="badge gray">첫 버전</span>
          ) : (
            <>
              <span className="badge gray">v{d.fromVersion} 대비</span>
              <span className={`badge ${d.added > 0 ? 'ok' : 'gray'}`}>새로 {d.added}</span>
              <span className={`badge ${d.changed > 0 ? 'info' : 'gray'}`}>바뀜 {d.changed}</span>
              <span className={`badge ${d.removed > 0 ? 'err' : 'gray'}`}>빠짐 {d.removed}</span>
            </>
          )}
        </span>
        {canCompare && (
          <button
            type="button"
            className={`btn sm ${compare ? 'on' : ''}`}
            onClick={() => compareMode.set(!compare)}
            aria-pressed={compare}
            title={
              compare
                ? '바뀐 칸의 이전 버전 값을 숨깁니다'
                : `바뀐 항목마다 v${d.fromVersion}의 값과 이 버전의 값을 나란히 보여 줍니다(빠진 항목은 맨 아래)`
            }
          >
            이전 버전과 비교
          </button>
        )}
        <span className="hint">{ago(version.createdAt)}</span>
        <span className="sp" />
        {canFeedback && (
          <button
            type="button"
            className="btn sm"
            onClick={() => setOpened(!fbOpen)}
            aria-expanded={fbOpen}
            aria-controls={fbId}
            title={fbOpen ? '피드백 칸을 접습니다(입력한 내용은 유지됩니다)' : `${label}에 피드백을 써서 새 버전을 만듭니다`}
          >
            {fbOpen ? '피드백 접기' : hasDraft ? `피드백 쓰기 (${draftCount})` : '피드백 쓰기'}
          </button>
        )}
        <DocMenu projectId={view.projectId} stage={stage} version={version} />
        {isCurrent && (
          <button
            className="btn primary"
            onClick={approve}
            disabled={busy || view.actions.approve !== null}
            title={view.actions.approve ?? `${label}을 승인하고 다음 단계를 시작합니다`}
          >
            <Check /> 승인
          </button>
        )}
      </div>
      {removed.length > 0 && <div className="why">빠진 항목: {removed.join(', ')}</div>}
      {!isCurrent && (
        <div className="why">
          이전 버전을 보고 있습니다. 승인과 피드백은 현재 버전에서 합니다.{' '}
          {view.currentId !== null && (
            <button className="link-btn" onClick={() => props.onSelect(view.currentId!)}>
              현재 버전으로
            </button>
          )}
        </div>
      )}
      {version.feedback !== null && (
        <div className="oldfb">
          이 버전에 남긴 피드백{version.feedback.text !== '' ? `: ${version.feedback.text}` : ''}
          {version.feedback.comments.length > 0 && ` (항목 코멘트 ${version.feedback.comments.length}개)`}
        </div>
      )}
      {/* 낡은 판은 판 아래 알림(JobNotice)이 같은 것을 말한다 — 여기서 겹쳐 쓰지 않는다 */}
      {isCurrent && version.status !== 'STALE' && view.actions.approve !== null && view.actions.feedback !== null && (
        <div className="why">{view.actions.approve}</div>
      )}
      {canFeedback && fbOpen && (
        <div className="fb" id={fbId}>
          <div className="field">
            <textarea
              className="in"
              autoFocus={opened === true}
              value={text}
              onChange={(e) => feedbackDrafts.set(version.id, e.target.value)}
              placeholder={`${label} 전체에 대한 피드백(예: 더 짧게, 도입에 질문을 던지며 시작). 카드마다 「코멘트」로 항목별 의견도 남길 수 있습니다.`}
              aria-label="전체 피드백"
            />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'stretch' }}>
            <span className="hint nowrap">항목 코멘트 {comments.size}개</span>
            <button
              className="btn"
              onClick={send}
              disabled={busy || empty}
              title={empty ? '피드백이나 항목 코멘트를 남기세요' : '피드백으로 새 버전을 만듭니다'}
            >
              피드백 보내기
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
