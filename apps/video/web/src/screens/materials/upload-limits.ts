import { BRIEF_MAX_BYTES, MATERIAL_MAX_BYTES } from '@api/limits.ts';

import { bytes } from '../../lib/format.ts';

/**
 * 자료 화면의 올리기 상한. 서버 검사와 같은 상수(`@api/limits.ts`)를 그대로 쓴다 — 상태 API 를 기다리거나 그것이 실패해도
 * 안내가 비거나 올리기 전 검사가 꺼지지 않는다.
 */
export type UploadKind = 'materials' | 'briefs';

export const UPLOAD_MAX_BYTES: Readonly<Record<UploadKind, number>> = { materials: MATERIAL_MAX_BYTES, briefs: BRIEF_MAX_BYTES };

/** 끌어 놓기 칸의 형식·크기 안내. */
export const UPLOAD_HINTS: Readonly<Record<UploadKind, string>> = {
  materials: `PDF, PPTX, PNG, JPG, WEBP · 파일 하나 ${bytes(MATERIAL_MAX_BYTES)} 까지 · 옛 .ppt 는 .pptx 로 저장해 올리세요`,
  briefs: `UTF-8 글 · 파일 하나 ${bytes(BRIEF_MAX_BYTES)} 까지`,
};

/**
 * 올리기 전에 크기로 거부할 이유(올려도 되면 null). 빈 파일도 여기서 거부한다 — 서버(Bun)는 빈 파일 조각의 이름을 버려
 * 「(이름 없음)」으로밖에 알려 주지 못하지만, 화면은 이름을 안다.
 */
export function oversizeReason(kind: UploadKind, size: number): string | null {
  if (size === 0) {
    return '빈 파일입니다.';
  }
  const max = UPLOAD_MAX_BYTES[kind];
  return size > max ? `${bytes(max)} 까지 올릴 수 있습니다(이 파일 ${bytes(size)}).` : null;
}
