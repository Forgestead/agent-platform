import { describe, expect, test } from 'bun:test';

import { TARGET_PRESET_MINUTES } from '@api/limits.ts';

import {
  categoryLabel,
  parseTargetMinutes,
  targetChoiceOf,
  targetLabel,
  targetMinutesText,
  targetOf,
} from '../src/lib/project-settings.ts';

describe('분류와 목표 길이 표시', () => {
  test('분류 라벨, 없으면 「분류 없음」', () => {
    expect(categoryLabel('LECTURE')).toBe('강의');
    expect(categoryLabel('TALK')).toBe('발표');
    expect(categoryLabel(null)).toBe('분류 없음');
  });

  test('목표 길이는 분과 초로, 없으면 Claude 가 정한다고', () => {
    expect(targetLabel(600)).toBe('목표 10분');
    expect(targetLabel(90)).toBe('목표 1분 30초');
    expect(targetLabel(null)).toBe('길이는 Claude 가 정함');
  });
});

describe('목표 길이 입력(프리셋 + 직접 입력)', () => {
  test('저장된 값에서 고른 칸을 정한다: 없음, 프리셋, 그 밖은 직접 입력', () => {
    expect(targetChoiceOf(null)).toBe('auto');
    for (const m of TARGET_PRESET_MINUTES) {
      expect(targetChoiceOf(m * 60)).toBe(m);
    }
    expect(targetChoiceOf(7 * 60)).toBe('custom');
    expect(targetChoiceOf(90)).toBe('custom');
  });

  test('직접 입력 칸에 보일 분', () => {
    expect(targetMinutesText(7 * 60)).toBe('7');
    expect(targetMinutesText(90)).toBe('1.5');
    expect(targetMinutesText(null)).toBe('');
  });

  test('분을 초로 바꾼다(1~60분)', () => {
    expect(parseTargetMinutes('7')).toEqual({ ok: true, targetSec: 420 });
    expect(parseTargetMinutes(' 1.5 ')).toEqual({ ok: true, targetSec: 90 });
    expect(parseTargetMinutes('1')).toEqual({ ok: true, targetSec: 60 });
    expect(parseTargetMinutes('60')).toEqual({ ok: true, targetSec: 3600 });
  });

  test('비었거나 수가 아니거나 범위 밖이면 이유를 준다', () => {
    for (const text of ['', '  ', '십분', '1e', '-3']) {
      const r = parseTargetMinutes(text);
      expect(r.ok).toBe(false);
    }
    expect(parseTargetMinutes('')).toEqual({ ok: false, reason: '목표 길이를 분으로 넣으세요(1~60).' });
    expect(parseTargetMinutes('0.5')).toEqual({ ok: false, reason: '목표 길이는 1분부터 60분까지입니다.' });
    expect(parseTargetMinutes('61')).toEqual({ ok: false, reason: '목표 길이는 1분부터 60분까지입니다.' });
    expect(parseTargetMinutes('180').ok).toBe(false);
    // 초로 떨어지지 않는 분(예: 1.333분)은 받지 않는다
    expect(parseTargetMinutes('1.333').ok).toBe(false);
  });

  test('고른 칸과 직접 입력 글에서 보낼 값을 만든다', () => {
    expect(targetOf('auto', '')).toEqual({ ok: true, targetSec: null });
    expect(targetOf(10, '99')).toEqual({ ok: true, targetSec: 600 });
    expect(targetOf('custom', '12')).toEqual({ ok: true, targetSec: 720 });
    expect(targetOf('custom', '').ok).toBe(false);
  });
});
