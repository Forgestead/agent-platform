import { describe, expect, test } from 'bun:test';

import { ApiError, exportUrl } from '../src/lib/api.ts';

describe('내보내기 주소', () => {
  test('단계는 소문자, 판은 id, 형식은 format', () => {
    expect(exportUrl(3, 'SCENES', 12, 'csv')).toBe('/api/projects/3/stages/scenes/versions/12/export?format=csv');
    expect(exportUrl(3, 'SCRIPT', 7, 'txt')).toBe('/api/projects/3/stages/script/versions/7/export?format=txt');
    expect(exportUrl(1, 'PLAN', 1, 'md')).toBe('/api/projects/1/stages/plan/versions/1/export?format=md');
  });
});

describe('API 오류', () => {
  test('인자 순서는 (status, message, body) 다(dev, research 와 같다)', () => {
    const e = new ApiError(413, '파일이 너무 큽니다.', { rejected: [] });
    expect(e.status).toBe(413);
    expect(e.message).toBe('파일이 너무 큽니다.');
    expect(e.body).toEqual({ rejected: [] });
    expect(e.name).toBe('ApiError');
    expect(new ApiError(0, '끊김').body).toBeNull();
  });
});
