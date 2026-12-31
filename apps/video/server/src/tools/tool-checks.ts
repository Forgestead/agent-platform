import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { targetRange, withinTarget } from '../api/limits.ts';
import type { PageRef, PlanData, ScriptData } from '../api/stage-data.ts';
import type { AssetRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import { formatSeconds } from '../stage/markdown.ts';
import { PPTX_MIME } from '../upload/check.ts';
import type { ToolContext } from './video-tools.ts';

/** 도구 처리기가 거부할 때 던진다 — 글이 그대로 Claude 에게 간다. */
export class ToolInputError extends Error {}

/** 자료를 확인할 때 보는 것: 어느 프로젝트인가. */
export type ToolScope = Pick<ToolContext, 'projectId' | 'assets'>;

export type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

/**
 * 처리기를 돌려 도구 결과로 바꾼다. 입력 오류(검사에 걸림: `ToolInputError`, 서비스의 `InputError`·`NotFoundError`)는
 * 그 이유를 Claude 에게 준다. 그 밖(DB 제약 등 서버 오류)은 원문을 로그에 남기고 사람이 읽을 이유만 준다 — 원문
 * (예: `FOREIGN KEY constraint failed`)은 Claude 가 고칠 수 있는 것이 아니고 내부를 드러낸다.
 * `saves` 는 도구가 남기는 것의 이름이다(서버 오류 글에 쓴다).
 */
export async function guard(name: string, saves: string, work: () => string | Promise<string>): Promise<ToolResult> {
  try {
    return { content: [{ type: 'text', text: await work() }] };
  } catch (e) {
    if (e instanceof ToolInputError || e instanceof InputError || e instanceof NotFoundError) {
      return { content: [{ type: 'text', text: e.message }], isError: true };
    }
    log.error(`맞춤 도구 ${name} 처리 중 오류: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    const text = `서버가 ${saves}을 저장하지 못했습니다(서버 오류, 자세한 것은 서버 로그). 같은 입력으로 다시 부르지 말고, 한 일을 짧게 답하고 끝내세요.`;
    return { content: [{ type: 'text', text }], isError: true };
  }
}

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
export function scriptSectionsOf(
  ctx: Pick<ToolContext, 'projectId' | 'stage' | 'stages'>,
  ids: readonly string[],
): { readonly known: string[]; readonly missing: string[] } {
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

/** 이 프로젝트의 자료(설명이 아닌)여야 한다. */
export function material(ctx: ToolScope, id: number): AssetRow {
  const row = ctx.assets.list(ctx.projectId, 'MATERIAL').find((a) => a.id === id);
  if (row === undefined) {
    const ids = ctx.assets
      .list(ctx.projectId, 'MATERIAL')
      .map((a) => `${a.id}(${a.file})`)
      .join(', ');
    throw new ToolInputError(`자료 id ${id} 은(는) 이 프로젝트의 자료가 아닙니다. 있는 자료: ${ids === '' ? '없음' : ids}.`);
  }
  return row;
}

export function checkRefs(ctx: ToolScope, refs: readonly PageRef[]): void {
  for (const ref of refs) {
    checkPage(material(ctx, ref.assetId), ref.page);
  }
}

/**
 * 번호 상한은 PPTX 만 본다(슬라이드 수는 뽑은 글에서 센 정확한 수). PDF 쪽 수는 어림이라(`pdf-pages.ts`, 압축된 쪽 객체를
 * 못 세어 적게 셀 수 있다) 그보다 큰 쪽 번호도 받는다 — 맞는 쪽을 거부하는 것이 틀린 쪽을 받는 것보다 나쁘다.
 */
export function checkPage(row: AssetRow, page: number | null): void {
  if (page !== null && row.mime === PPTX_MIME && row.pages !== null && page > row.pages) {
    throw new ToolInputError(`${row.file} 은(는) 슬라이드 ${row.pages}장까지입니다(받은 번호 ${page}).`);
  }
}
