import { withinTarget } from '@api/limits.ts';
import { type FeedbackComment, type PlanData, type ProjectSettings, STAGE_LABELS } from '@api/stage-data.ts';
import type { ProjectSummary, StageView, VersionView } from '@api/types.ts';

import { seconds } from '../../lib/format.ts';
import { categoryLabel } from '../../lib/project-settings.ts';

/** 기획 판을 만들 때의 설정과 지금 프로젝트 설정이 어긋난 것. */
export interface SettingsNotice {
  /** 화면에 보일 줄(어긋난 것마다 하나). */
  readonly lines: readonly string[];
  /** 「지금 설정에 맞춰 다시 하기」가 보낼 피드백 글. */
  readonly feedback: string;
}

/**
 * 기획 화면의 어긋남 알림. 보고 있는 판이 현재 판이고 이 단계 작업이 없을 때만 낸다.
 * - 분류: 판에 찍힌 분류(`madeWith`, 옛 판은 분류 없음으로 본다)와 지금 분류가 다르다.
 * - 목표 길이: 지금 목표가 있고 기획의 길이가 그 허용 폭 밖이다(`save_plan` 검사와 같은 `withinTarget`).
 *   목표를 지웠거나(Claude 가 정함) 조금 바꿔 기획이 여전히 폭 안이면 어긋난 것이 아니다.
 */
export function settingsNoticeOf(now: ProjectSettings, view: StageView, version: VersionView): SettingsNotice | null {
  if (view.stage !== 'PLAN' || version.id !== view.currentId || view.activeJob !== null) {
    return null;
  }
  const plan = version.data as PlanData;
  const made = plan.madeWith ?? { category: null, targetSec: null };
  const lines: string[] = [];
  const asks: string[] = [];
  if (now.category !== made.category) {
    const before = categoryLabel(made.category);
    if (now.category === null) {
      lines.push(`분류를 지웠습니다(이 기획은 ${before})`);
      asks.push(`- 분류: 정하지 않음(이 기획은 ${before}). 분류 지침 없이 설명과 자료에 맞게 고칩니다.`);
    } else {
      const label = categoryLabel(now.category);
      lines.push(`분류가 ${label}${roParticle(label)} 바뀌었습니다(이 기획은 ${before})`);
      asks.push(`- 분류: ${label}(이 기획은 ${before}). ${label}에 맞는 구성과 말투로 고칩니다.`);
    }
  }
  if (now.targetSec !== null && !withinTarget(plan.durationSec, now.targetSec)) {
    lines.push(`목표 길이 ${seconds(now.targetSec)}, 이 기획은 ${seconds(plan.durationSec)}`);
    asks.push(`- 목표 길이 ${seconds(now.targetSec)}(이 기획은 ${seconds(plan.durationSec)}). 길이와 구성의 초를 목표에 맞춥니다.`);
  }
  if (lines.length === 0) {
    return null;
  }
  return { lines, feedback: ['프로젝트 설정이 바뀌었습니다. 지금 설정에 맞춰 기획을 고쳐 주세요.', ...asks].join('\n') };
}

/**
 * 「지금 설정에 맞춰 다시 하기」가 보낼 피드백. 검토 막대의 「피드백 보내기」와 같이 그 판의 초안(전체 피드백 글,
 * 항목 코멘트)을 함께 보낸다 — 버리면 보낸 뒤 지난 판이 되어 다시 보낼 길이 없다. 전체 글은 미리 채운 글 뒤에 붙인다.
 */
export function redoFeedback(
  notice: SettingsNotice,
  draftText: string,
  draftComments: readonly FeedbackComment[],
): { readonly text: string; readonly comments: readonly FeedbackComment[] } {
  const draft = draftText.trim();
  return { text: draft === '' ? notice.feedback : `${notice.feedback}\n\n${draft}`, comments: draftComments };
}

/**
 * 기획 새 판이 저장되면 낡게 될 뒤 단계의 현재 판(대본, 장면). 있으면 확인 창에 보일 글, 없으면 null.
 * 이미 낡은 판은 더 바뀌지 않으니 세지 않는다.
 */
export function staleWarning(stages: ProjectSummary['stages']): string | null {
  const after = (['SCRIPT', 'SCENES'] as const)
    .map((stage) => ({ stage, cur: stages[stage] }))
    .filter(({ cur }) => cur !== null && cur.status !== 'STALE' && cur.status !== 'SUPERSEDED')
    .map(({ stage, cur }) => `${STAGE_LABELS[stage]} ${cur!.version}판`);
  return after.length === 0 ? null : `새 기획 판이 저장되면 ${after.join(', ')}이 낡은 판이 됩니다(앞 단계가 바뀌어 다시 만들어야 합니다).`;
}

/** 「(으)로」: 받침이 없거나 ㄹ 받침이면 「로」, 그 밖의 받침이면 「으로」. */
function roParticle(word: string): string {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  if (code < 0 || code > 11171) {
    return '로';
  }
  const final = code % 28;
  return final === 0 || final === 8 ? '로' : '으로';
}
