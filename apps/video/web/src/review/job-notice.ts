import { type Feedback, STAGE_LABELS, type StageName } from '@api/stage-data.ts';
import type { JobView, StageView, VersionView } from '@api/types.ts';

/** 바로 앞 단계(기획의 앞은 자료라 판이 없다). */
const UPSTREAM_STAGE: Readonly<Record<StageName, StageName | null>> = { PLAN: null, SCRIPT: 'PLAN', SCENES: 'SCRIPT' };

/** 판이 있는 화면의 작업 알림 하나. 위에서부터 먼저 맞는 것을 보인다. */
export type JobNotice =
  /** 이 단계 작업이 줄에 있거나 돈다. */
  | { readonly kind: 'running'; readonly job: JobView }
  /** 다시 하기(피드백)가 판을 저장하지 않고 질문만 남겼다 — 답한 뒤 같은 피드백을 다시 보낸다. */
  | {
      readonly kind: 'asked';
      readonly text: string;
      readonly feedback: Feedback;
      readonly versionId: number;
      /** 다시 보내기를 막는 이유: 이 단계에 열린 질문이 남아 있다(답이 없으면 Claude 가 같은 질문만 다시 남긴다). */
      readonly resendBlocked: string | null;
    }
  /** 현재 판이 낡았다. `blocked` 가 있으면 다시 만들 수 없는 이유. */
  | { readonly kind: 'stale'; readonly text: string; readonly blocked: string | null }
  /** 현재 판 뒤의 마지막 작업이 실패했다. */
  | { readonly kind: 'failed'; readonly job: JobView };

/** 판이 있을 때(보고 있는 판 `version`) 보일 작업 알림. 없으면 null. */
export function jobNoticeOf(view: StageView, version: VersionView): JobNotice | null {
  if (view.activeJob !== null) {
    return { kind: 'running', job: view.activeJob };
  }
  const current = view.versions.find((x) => x.id === view.currentId);
  if (current === undefined || version.id !== current.id) {
    return null;
  }
  const label = STAGE_LABELS[view.stage];
  const last = view.lastJob;
  // 현재 판보다 뒤에 끝난 작업만 본다(현재 판을 만든 작업이거나 그 앞이면 지난 일)
  const after = last !== null && (current.jobId ?? 0) < last.id ? last : null;
  const asked = after === null ? 0 : askedOnly(after);
  if (after?.kind === 'REVISE' && asked > 0 && current.feedback !== null) {
    const open = view.questions.filter((q) => q.status === 'OPEN').length;
    return {
      kind: 'asked',
      text:
        `피드백 반영이 새 버전을 만들지 않고 「확인할 것」 ${asked}개를 남겼습니다. 아래 질문에 답한 뒤 피드백을 다시 보내세요. ` +
        `보낸 피드백은 이 ${label} v${current.version}에 남아 있습니다(검토 막대의 「이 버전에 남긴 피드백」).`,
      feedback: current.feedback,
      versionId: current.id,
      resendBlocked: open > 0 ? `질문 ${open}개에 먼저 답해 주세요.` : null,
    };
  }
  if (current.status === 'STALE') {
    const up = UPSTREAM_STAGE[view.stage];
    const upLabel = up === null ? '이전 단계' : STAGE_LABELS[up];
    const head = `이전 단계에 새 버전이 저장되어 이 ${label}(v${current.version})은 업데이트가 필요합니다.`;
    const tail =
      view.actions.run === null
        ? `${upLabel}은 승인돼 있습니다. 「다시 만들기」로 새로 만들거나 피드백으로 수정할 수 있습니다.`
        : `${upLabel}의 새 버전을 승인하면 ${label}을 바로 새로 만듭니다.`;
    return { kind: 'stale', text: `${head} ${tail}`, blocked: view.actions.run };
  }
  if (after !== null && after.status === 'FAILED') {
    return { kind: 'failed', job: after };
  }
  return null;
}

/** 판을 저장하지 않고 질문만 남기고 끝난 작업이면 질문 수, 아니면 0(작업 결과 `{ saved: false, questions }`). */
function askedOnly(job: JobView): number {
  if (job.status !== 'DONE' || typeof job.result !== 'object' || job.result === null) {
    return 0;
  }
  const r = job.result as { saved?: unknown; questions?: unknown };
  return r.saved === false && typeof r.questions === 'number' ? r.questions : 0;
}
