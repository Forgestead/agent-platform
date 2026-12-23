import { describe, expect, test } from 'bun:test';

import { changedFields, itemFields } from '../src/api/item-fields.ts';
import type { PlanData, ScenesData, ScriptData } from '../src/api/stage-data.ts';
import { diffVersions, itemLabel } from '../src/stage/diff.ts';

const plan: PlanData = {
  title: '영상',
  audience: '개발자',
  goal: '이해',
  durationSec: 60,
  tone: '친근',
  keyMessages: ['하나', '둘'],
  sections: [
    { id: 'intro', name: '도입', seconds: 10, summary: '인사', materials: [] },
    { id: 'body', name: '본론', seconds: 50, summary: '설명', materials: [{ assetId: 1, page: 2 }] },
  ],
};

describe('판 비교', () => {
  test('첫 버전은 비교하지 않는다', () => {
    expect(diffVersions('PLAN', null, plan, null)).toEqual({ fromVersion: null, added: 0, removed: 0, changed: 0, items: {} });
  });

  test('기획: 머리 칸·핵심 메시지·구성의 추가·삭제·변경을 센다', () => {
    const next: PlanData = {
      ...plan,
      tone: '진지',
      keyMessages: ['하나', '둘', '셋'],
      sections: [
        { id: 'body', name: '본론', seconds: 40, summary: '설명', materials: [{ assetId: 1, page: 2 }] },
        { id: 'outro', name: '마무리', seconds: 10, summary: '끝', materials: [] },
      ],
    };
    const diff = diffVersions('PLAN', plan, next, 1);
    expect(diff).toEqual({
      fromVersion: 1,
      added: 2,
      removed: 1,
      changed: 2,
      items: {
        'meta:tone': 'changed',
        'message:3': 'added',
        'section:body': 'changed',
        'section:outro': 'added',
        'section:intro': 'removed',
      },
    });
  });

  test('대본: 계산한 읽는 시간은 비교하지 않는다', () => {
    const a: ScriptData = {
      sections: [{ id: 'intro', name: '도입', seconds: 10, narration: '안녕', onScreenText: '', readingSec: 0.3, overflow: false }],
      totalSec: 10,
      readingTotalSec: 0.3,
    };
    const b: ScriptData = { ...a, sections: [{ ...a.sections[0]!, readingSec: 9 }] };
    expect(diffVersions('SCRIPT', a, b, 1).changed).toBe(0);
    const c: ScriptData = { ...a, sections: [{ ...a.sections[0]!, narration: '반가워요' }] };
    expect(diffVersions('SCRIPT', a, c, 1).items).toEqual({ 'section:intro': 'changed' });
  });

  test('장면: 장면 번호로 짝짓는다', () => {
    const scene = { no: 1, seconds: 5, visual: '화면', narration: '말', sources: [], shot: 'SHOOT' as const, note: '', sectionId: null };
    const a: ScenesData = { scenes: [scene], totalSec: 5 };
    const b: ScenesData = {
      scenes: [
        { ...scene, visual: '다른 화면' },
        { ...scene, no: 2 },
      ],
      totalSec: 10,
    };
    expect(diffVersions('SCENES', a, b, 3)).toMatchObject({ fromVersion: 3, added: 1, changed: 1, removed: 0 });
  });

  test('항목 열쇠를 사람이 읽는 이름으로', () => {
    expect(itemLabel('PLAN', plan, 'section:body')).toBe('구성 「본론」(body)');
    expect(itemLabel('PLAN', plan, 'message:2')).toBe('핵심 메시지 2 「둘」');
    expect(itemLabel('PLAN', plan, 'meta:tone')).toBe('말투');
    expect(itemLabel('SCENES', { scenes: [], totalSec: 0 }, 'scene:4')).toBe('장면 4');
    expect(itemLabel('PLAN', plan, 'section:gone')).toBe('구성 gone');
  });
});

describe('항목 칸(이전 버전 나란히)', () => {
  test('기획: 머리 칸, 핵심 메시지, 구성의 칸을 화면 순서로', () => {
    const fields = itemFields('PLAN', plan);
    expect([...fields.keys()]).toEqual([
      'meta:title',
      'meta:audience',
      'meta:goal',
      'meta:durationSec',
      'meta:tone',
      'message:1',
      'message:2',
      'section:intro',
      'section:body',
    ]);
    expect(fields.get('meta:durationSec')).toEqual([{ name: '길이', value: 60 }]);
    expect(fields.get('section:body')).toEqual([
      { name: '이름', value: '본론' },
      { name: '초', value: 50 },
      { name: '요약', value: '설명' },
      { name: '쓸 자료', value: [{ assetId: 1, page: 2 }] },
    ]);
  });

  test('서버가 찍은 설정(madeWith)과 계산한 값은 칸에 없다', () => {
    const made: PlanData = { ...plan, madeWith: { category: 'TALK', targetSec: 60 } };
    expect(itemFields('PLAN', made)).toEqual(itemFields('PLAN', plan));
    const script: ScriptData = {
      sections: [{ id: 'a', name: '도입', seconds: 10, narration: '안녕', onScreenText: '', readingSec: 0.3, overflow: false }],
      totalSec: 10,
      readingTotalSec: 0.3,
    };
    expect(
      itemFields('SCRIPT', script)
        .get('section:a')!
        .map((f) => f.name),
    ).toEqual(['이름', '초', '내레이션', '화면 텍스트']);
  });

  test('장면: 종류는 라벨로, 구성 없음은 빈 글로', () => {
    const scene = { no: 3, seconds: 5, visual: '화면', narration: '', sources: [], shot: 'SCREEN' as const, note: '', sectionId: null };
    const f = itemFields('SCENES', { scenes: [scene], totalSec: 5 }).get('scene:3')!;
    expect(f.find((x) => x.name === '종류')?.value).toBe('화면 녹화');
    expect(f.find((x) => x.name === '구성')?.value).toBe('');
  });

  test('바뀐 칸만 앞 값과 함께 돌려준다', () => {
    const before = itemFields('PLAN', plan).get('section:body')!;
    const after = itemFields('PLAN', {
      ...plan,
      sections: [plan.sections[0]!, { ...plan.sections[1]!, seconds: 40, materials: [{ assetId: 1, page: 3 }] }],
    }).get('section:body')!;
    expect(changedFields(before, after)).toEqual([
      { name: '초', before: 50, after: 40 },
      { name: '쓸 자료', before: [{ assetId: 1, page: 2 }], after: [{ assetId: 1, page: 3 }] },
    ]);
    expect(changedFields(before, before)).toEqual([]);
  });
});
