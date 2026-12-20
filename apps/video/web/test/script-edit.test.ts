import type { ScriptSection } from '@api/stage-data.ts';
import { describe, expect, test } from 'bun:test';

import { draftsOf, editCheck, previewOf } from '../src/lib/script-edit.ts';

const sections: ScriptSection[] = [
  { id: 'intro', name: '도입', seconds: 10, narration: '가'.repeat(35), onScreenText: '', readingSec: 5, overflow: false },
  { id: 'body', name: '본론', seconds: 20, narration: '본론', onScreenText: '표', readingSec: 0.3, overflow: false },
];

describe('대본 직접 고치기(화면 계산)', () => {
  test('처음 초안은 지금 판 그대로, 바뀐 것 없음', () => {
    const d = draftsOf(sections);
    expect(d.intro).toEqual({ narration: '가'.repeat(35), onScreenText: '', seconds: '10' });
    expect(previewOf(sections[0]!, d.intro!)).toEqual({ readingSec: 5, seconds: 10, overflow: false, changed: false });
    expect(editCheck(sections, d)).toEqual({ ok: false, reason: '바뀐 것이 없습니다.', changed: 0 });
  });

  test('고친 글로 읽는 시간과 넘침을 바로 잰다(말하기 속도 반영)', () => {
    const draft = { narration: '가'.repeat(84), onScreenText: '', seconds: '10' };
    expect(previewOf(sections[0]!, draft)).toEqual({ readingSec: 12, seconds: 10, overflow: true, changed: true });
    expect(previewOf(sections[0]!, draft, 6)).toMatchObject({ readingSec: 14 });
    expect(previewOf(sections[0]!, { ...draft, seconds: '1.5' }).seconds).toBeNull();
  });

  test('보낼 값: 앞뒤 공백을 떼고 초는 숫자로', () => {
    const d = { ...draftsOf(sections), body: { narration: ' 본론을 고침 ', onScreenText: ' 새 표 ', seconds: ' 25 ' } };
    expect(editCheck(sections, d)).toEqual({
      ok: true,
      changed: 1,
      sections: [
        { id: 'intro', narration: '가'.repeat(35), onScreenText: '', seconds: 10 },
        { id: 'body', narration: '본론을 고침', onScreenText: '새 표', seconds: 25 },
      ],
    });
  });

  test('잘못된 초, 빈 내레이션, 너무 긴 글은 이유를 돌려준다', () => {
    const base = draftsOf(sections);
    expect(editCheck(sections, { ...base, intro: { ...base.intro!, seconds: '0' } })).toMatchObject({
      ok: false,
      reason: expect.stringContaining('1~3600'),
    });
    expect(editCheck(sections, { ...base, intro: { ...base.intro!, seconds: 'x' } })).toMatchObject({ ok: false });
    expect(editCheck(sections, { ...base, body: { ...base.body!, narration: ' ' } })).toMatchObject({
      ok: false,
      reason: '「본론」 구성의 내레이션이 비었습니다.',
    });
    expect(editCheck(sections, { ...base, body: { ...base.body!, onScreenText: '가'.repeat(601) } })).toMatchObject({
      ok: false,
      reason: expect.stringContaining('600자'),
    });
  });
});
