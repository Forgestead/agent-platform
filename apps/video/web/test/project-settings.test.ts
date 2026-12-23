import { TARGET_PRESET_MINUTES } from '@api/limits.ts';
import { describe, expect, test } from 'bun:test';

import {
  categoryLabel,
  parseSpeechRate,
  parseTargetMinutes,
  speechChoiceOf,
  speechLabel,
  speechOf,
  targetChoiceOf,
  targetLabel,
  targetMinutesText,
  targetOf,
  targetToSave,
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

  test('십진수 분만 받는다(16진수, 지수, 부호, 쉼표는 거부)', () => {
    for (const text of ['0x10', '1e2', '1E1', '+5', '.5', '5.', '1,5', '7분', 'Infinity']) {
      expect(parseTargetMinutes(text)).toEqual({ ok: false, reason: '목표 길이를 분으로 넣으세요(1~60).' });
    }
  });

  test('고른 칸과 직접 입력 글에서 보낼 값을 만든다', () => {
    expect(targetOf('auto', '')).toEqual({ ok: true, targetSec: null });
    expect(targetOf(10, '99')).toEqual({ ok: true, targetSec: 600 });
    expect(targetOf('custom', '12')).toEqual({ ok: true, targetSec: 720 });
    expect(targetOf('custom', '').ok).toBe(false);
  });

  test('설정 창에서 목표 칸을 건드리지 않았으면 저장된 값을 그대로 쓴다(다시 풀지 않는다)', () => {
    // API 로 넣은 100초는 칸에 1.667분으로 보이지만, 이름만 바꿀 때 막히지 않는다
    expect(targetChoiceOf(100)).toBe('custom');
    expect(parseTargetMinutes(targetMinutesText(100)).ok).toBe(false);
    expect(targetToSave({ before: 100, touched: false, choice: 'custom', custom: '1.667' })).toEqual({ ok: true, targetSec: 100 });
    expect(targetToSave({ before: null, touched: false, choice: 'auto', custom: '' })).toEqual({ ok: true, targetSec: null });
    // 건드렸으면 칸의 값을 푼다
    expect(targetToSave({ before: 100, touched: true, choice: 'custom', custom: '1.667' }).ok).toBe(false);
    expect(targetToSave({ before: 100, touched: true, choice: 5, custom: '' })).toEqual({ ok: true, targetSec: 300 });
    // 새 프로젝트(before 없음)는 늘 칸의 값을 쓴다
    expect(targetToSave({ before: undefined, touched: false, choice: 10, custom: '' })).toEqual({ ok: true, targetSec: 600 });
  });
});

describe('말하기 속도 입력(프리셋 + 직접 입력)', () => {
  test('칩 글: 없으면 기본 초당 7자', () => {
    expect(speechLabel(null)).toBe('초당 7자');
    expect(speechLabel(8.5)).toBe('초당 8.5자');
  });

  test('저장된 값에서 고른 칸: 없음은 기본, 프리셋, 그 밖은 직접 입력', () => {
    expect(speechChoiceOf(null)).toBe('default');
    expect(speechChoiceOf(7)).toBe('default');
    expect(speechChoiceOf(6)).toBe(6);
    expect(speechChoiceOf(8.5)).toBe(8.5);
    expect(speechChoiceOf(9)).toBe('custom');
  });

  test('직접 입력은 초당 4~12자, 0.5자 단위(서버와 같은 검사)', () => {
    expect(parseSpeechRate(' 6.5 ')).toEqual({ ok: true, speechRate: 6.5 });
    expect(parseSpeechRate('3').ok).toBe(false);
    expect(parseSpeechRate('6.3').ok).toBe(false);
    expect(parseSpeechRate('0x8').ok).toBe(false);
    expect(parseSpeechRate('').ok).toBe(false);
  });

  test('보낼 값: 기본은 null, 프리셋은 그 값, 직접 입력은 읽은 값', () => {
    expect(speechOf('default', '')).toEqual({ ok: true, speechRate: null });
    expect(speechOf(6, '')).toEqual({ ok: true, speechRate: 6 });
    expect(speechOf('custom', '9.5')).toEqual({ ok: true, speechRate: 9.5 });
  });
});
