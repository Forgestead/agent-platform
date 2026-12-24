import { type Stance, STANCE_LABELS, STANCES } from '@api/research.ts';
import type { ClaimCheckItem, ClaimCheckView } from '@api/views.ts';

/** 「방향 점검」 카드의 글(시험: test/claim-check.test.ts). */

/** 「뒷받침 2편(확인 1편)」. 없는 것은 뺀다. */
export function countTexts(counts: ClaimCheckItem['counts']): readonly { readonly stance: Stance; readonly text: string }[] {
  return STANCES.filter((s) => counts[s].total > 0).map((stance) => {
    const { total, confirmed } = counts[stance];
    return { stance, text: `${STANCE_LABELS[stance]} ${total}편${confirmed === total ? '' : `(확인 ${confirmed}편)`}` };
  });
}

/** 새 실험 창에 미리 채울 글. */
export function proposalIdea(i: Pick<ClaimCheckItem, 'claim'>, p: { readonly title: string; readonly brief: string }): string {
  return `${i.claim} 방향 점검에서: ${p.title}\n${p.brief}`;
}

/** 점검이 언제 것이고 지금도 맞는지 한 줄. */
export function checkNote(v: Pick<ClaimCheckView, 'checkedAt' | 'stale' | 'compared'>): string {
  const within = `비교한 선행연구 ${v.compared}편 안에서의 판단입니다.`;
  if (v.checkedAt === null) {
    return `${within} 점검하면 주장마다 다음에 할 일을 제안합니다.`;
  }
  return v.stale ? `점검한 뒤 비교나 원문 검증이 바뀌었습니다. 다시 점검하세요. ${within}` : within;
}
