/**
 * 「이어서 새 실험」과 「실험으로」: 끝난 실험의 결론이나 문헌의 공백을 새 실험 창의 아이디어 칸에 미리 채운다(순수 함수,
 * 시험: test/next-idea.test.ts). 미리 채울 뿐이고 계획 접수는 사람이 「계획 세우기」를 눌러야 한다.
 * 새 실험 창은 주소로 연다: `/experiments?new=1`, 미리 채울 글은 `idea` 쿼리에.
 */
import { stripMarkdown } from '@api/plain-text.ts';
import type { ExperimentStatus } from '@api/research.ts';

import { pad3 } from '../../lib/format.ts';
import { hrefOf, type TabId } from '../../lib/router.ts';

/** 주소에 싣는 결론 글의 상한(글자). */
const CONCLUSION_CHARS = 600;

/** 여러 줄 글을 한 줄로 줄이고 앞 `max`자만(넘치면 줄임표). */
function clip(text: string, max: number): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max).join('')}…`;
}

/** 이어서 새 실험을 열 수 있는 상태: 끝난 실험(완료, 실패, 중단). */
export function canContinue(status: ExperimentStatus): boolean {
  return status === 'DONE' || status === 'FAILED' || status === 'ABORTED';
}

/** `실험 003 「제목」에 이어: <결론>`. 결론의 마크다운 기호는 문맥 프롬프트와 같은 함수로 뗀다. 결론이 없으면 머리만. */
export function continueIdea(e: { readonly no: number; readonly title: string; readonly conclusion: string | null }): string {
  return `실험 ${pad3(e.no)} 「${e.title}」에 이어: ${clip(stripMarkdown(e.conclusion ?? ''), CONCLUSION_CHARS)}`;
}

/** `문헌의 공백에서: <공백>`. 한 문헌의 공백이면 제목을 함께 적는다. */
export function gapIdea(gap: string, paperTitle?: string): string {
  const from = paperTitle === undefined ? '문헌의 공백에서' : `문헌 「${paperTitle}」의 공백에서`;
  return `${from}: ${clip(gap, CONCLUSION_CHARS)}`;
}

/** 새 실험 창을 여는 주소. */
export function newExperimentHref(idea = ''): string {
  return hrefOf('experiments', { new: 1, idea });
}

/** 주소에서 새 실험 창의 상태를 읽는다: 실험 탭의 목록(`id` 없음)에서 `new` 가 있을 때만 연다. */
export function newExperimentOf(tab: TabId, query: URLSearchParams): { readonly open: boolean; readonly idea: string } {
  const open = tab === 'experiments' && query.has('new') && !query.has('id');
  return { open, idea: open ? (query.get('idea') ?? '') : '' };
}
