import { describe, expect, test } from 'bun:test';

import { ApiError } from '../src/lib/api.ts';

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
