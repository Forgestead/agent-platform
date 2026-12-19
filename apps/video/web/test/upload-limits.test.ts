import { describe, expect, test } from 'bun:test';

import { BRIEF_MAX_BYTES, MATERIAL_MAX_BYTES } from '@api/limits.ts';

import { UPLOAD_HINTS, oversizeReason } from '../src/screens/materials/upload-limits.ts';

const MB = 1024 * 1024;

describe('자료 화면의 올리기 상한(상태 API 없이 서버와 같은 상수)', () => {
  test('안내에 크기가 늘 들어 있다(빈칸 「파일 하나  까지」가 아니다)', () => {
    expect(UPLOAD_HINTS.materials).toContain('파일 하나 200MB 까지');
    expect(UPLOAD_HINTS.briefs).toContain('파일 하나 1MB 까지');
    expect(UPLOAD_HINTS.materials).not.toContain('하나  까지');
  });

  test('올리기 전 크기 검사는 늘 켜져 있다: 상한까지는 통과, 넘으면 이유', () => {
    expect(MATERIAL_MAX_BYTES).toBe(200 * MB);
    expect(oversizeReason('materials', MATERIAL_MAX_BYTES)).toBeNull();
    expect(oversizeReason('materials', 300 * MB)).toBe('200MB 까지 올릴 수 있습니다(이 파일 300MB).');
    expect(oversizeReason('briefs', BRIEF_MAX_BYTES)).toBeNull();
    expect(oversizeReason('briefs', BRIEF_MAX_BYTES + 1)).toContain('1MB 까지');
    // 빈 파일은 서버가 이름을 모르므로 화면에서 이름과 함께 거부한다
    expect(oversizeReason('materials', 0)).toBe('빈 파일입니다.');
  });
});
