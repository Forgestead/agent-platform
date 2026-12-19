import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { KEYS, readText, writeText } from '../src/lib/storage.ts';

describe('브라우저 저장소', () => {
  test('열쇠는 모두 va- 로 시작하고 서로 겹치지 않는다', () => {
    const keys = Object.values(KEYS);
    for (const key of keys) {
      expect(key.startsWith('va-')).toBe(true);
    }
    expect(new Set(keys).size).toBe(keys.length);
  });

  test('첫 그리기 전 테마 스크립트(index.html)는 같은 열쇠를 읽는다', () => {
    const html = readFileSync(join(import.meta.dir, '../index.html'), 'utf8');
    expect(html).toContain(`localStorage.getItem('${KEYS.theme}')`);
  });

  test('저장소를 쓸 수 없으면 읽기는 null, 쓰기는 버린다(던지지 않는다)', () => {
    // bun test 에는 window 가 없다: 막힌 저장소와 같다
    expect(readText(KEYS.theme)).toBeNull();
    expect(readText(`${KEYS.reviewPrefix}1`, 'session')).toBeNull();
    expect(() => writeText(KEYS.theme, 'light')).not.toThrow();
    expect(() => writeText(`${KEYS.reviewTextPrefix}1`, null, 'session')).not.toThrow();
  });
});
