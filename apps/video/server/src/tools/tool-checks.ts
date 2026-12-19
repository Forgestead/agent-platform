import { targetRange, withinTarget } from '../api/limits.ts';
import type { PlanData, ScriptData } from '../api/stage-data.ts';
import { formatSeconds } from '../stage/markdown.ts';
import type { ToolContext } from './video-tools.ts';

/** 도구 처리기가 거부할 때 던진다 — 글이 그대로 Claude 에게 간다. */
export class ToolInputError extends Error {}

/**
 * 기획 도구가 목표 길이를 확인한다. 프로젝트에 목표가 있으면 기획의 길이(`durationSec`)와 구성 초의 합계가 모두
 * 그 허용 폭(±10%) 안이어야 한다(대본과 장면의 실제 길이는 구성 초가 정한다). 목표가 없으면(Claude 가 정함) 보지 않는다.
 */
export function checkTarget(targetSec: number | null, durationSec: number, sectionsTotal: number): void {
  if (targetSec === null) {
    return;
  }
  const { min, max } = targetRange(targetSec);
  const target = `목표 길이는 ${formatSeconds(targetSec)}(${targetSec}초)입니다`;
  const owner = '목표 길이는 사람이 프로젝트 설정에서 바꿉니다.';
  if (!withinTarget(durationSec, targetSec)) {
    throw new ToolInputError(
      `${target}. durationSec 를 ${min}~${max}초 안으로 주고 구성의 초도 거기에 맞추세요(받은 값 ${durationSec}초). ${owner}`,
    );
  }
  if (!withinTarget(sectionsTotal, targetSec)) {
    throw new ToolInputError(
      `구성 초의 합계가 ${sectionsTotal}초입니다. ${target}. 구성의 초를 고쳐 합계를 ${min}~${max}초 안으로 맞추세요. ${owner}`,
    );
  }
}

/**
 * 대본·장면 도구가 앞 단계의 구성 id 를 확인한다.
 * - 대본: 승인된 기획의 구성 id 만 쓴다. 기획에 있는데 대본에 없는 구성은 안내만 한다(`missing`).
 * - 장면: 승인된 대본의 구성 id(`known`)만 쓴다.
 */
export function scriptSectionsOf(ctx: ToolContext, ids: readonly string[]): { readonly known: string[]; readonly missing: string[] } {
  if (ctx.stage === 'SCENES') {
    const script = ctx.stages.approved(ctx.projectId, 'SCRIPT');
    return { known: script === null ? [] : (script.data as ScriptData).sections.map((s) => s.id), missing: [] };
  }
  const plan = ctx.stages.approved(ctx.projectId, 'PLAN');
  if (plan === null) {
    throw new ToolInputError('승인된 기획이 없습니다. 대본은 승인된 기획의 구성으로 씁니다.');
  }
  const known = (plan.data as PlanData).sections.map((s) => s.id);
  const unknown = ids.filter((id) => !known.includes(id));
  if (unknown.length > 0) {
    throw new ToolInputError(`승인된 기획에 없는 구성 id: ${unknown.join(', ')}. 기획의 구성 id: ${known.join(', ')}.`);
  }
  return { known, missing: known.filter((id) => !ids.includes(id)) };
}
