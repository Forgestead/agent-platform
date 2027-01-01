import type { StoryView } from '@api/story.ts';

/** 시청자 점검의 상태 배지. */
export function storyBadge({ audience }: StoryView): { readonly cls: string; readonly label: string } {
  if (audience === null) {
    return { cls: 'gray', label: '점검 전' };
  }
  const left = audience.findings.length;
  return left === 0 ? { cls: 'ok', label: '지루한 곳 없음' } : { cls: 'wait', label: `지루한 곳 ${left}개 남음` };
}
