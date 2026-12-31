import type { CheckView } from '@api/check.ts';
import type { ReviewView } from '@api/review.ts';

/** 내용 검증의 상태 배지. */
export function checkBadge(check: CheckView | null): { readonly cls: string; readonly label: string } {
  switch (check?.status) {
    case undefined:
      return { cls: 'gray', label: '검증 전' };
    case 'RUNNING':
      return { cls: 'run', label: '검증 중' };
    case 'PASSED':
      return { cls: 'ok', label: '지적 없음' };
    case 'FOUND':
      return { cls: 'wait', label: `지적 ${check!.findings.length}개` };
    default:
      return { cls: 'err', label: '검증 실패' };
  }
}

/** 영상 검증의 상태 배지. */
export function reviewBadge(review: ReviewView | null): { readonly cls: string; readonly label: string } {
  switch (review?.status) {
    case undefined:
      return { cls: 'gray', label: '검증 전' };
    case 'RUNNING':
      return { cls: 'run', label: '검증 중' };
    case 'FIXING':
      return { cls: 'run', label: '지적 반영 중' };
    case 'PASSED':
      return { cls: 'ok', label: '지적 없음' };
    case 'FOUND':
      return { cls: 'wait', label: `지적 ${review!.findings.length}개` };
    case 'ACCEPTED':
      return { cls: 'gray', label: '그대로 두기로 함' };
    default:
      return { cls: 'err', label: '검증 실패' };
  }
}

/** 영상을 만들기 전에 사람이 봐야 하는 검증(서버 `needsLook` 과 같다). */
export function needsLook(check: CheckView | null): boolean {
  return check?.status === 'FOUND' || check?.status === 'FAILED';
}
