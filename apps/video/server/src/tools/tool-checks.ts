import type { PlanData, ScriptData } from '../api/stage-data.ts';
import type { ToolContext } from './video-tools.ts';

/** 도구 처리기가 거부할 때 던진다 — 글이 그대로 Claude 에게 간다. */
export class ToolInputError extends Error {}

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
