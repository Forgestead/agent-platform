import { describe, expect, test } from 'bun:test';

import { answersText, glanceOf, questionsOf, typeName } from '../src/design/brief.ts';

const GLANCE = `### 결론
동 하나만 크게 보는 화면을 만듭니다.
### 달라지는 점
- 최대 확대 | 15단계 | 19단계
- 조건 | \`a || b\` | \`a | b\` 하나만
### 화면: 동 상세 지도
- 왼쪽 | 레이어 | 목록 | 정비사업, 용도지역
- 가운데 | 지도 (새로) | 지도 | 동 경계
### 흐름
- 동 선택 | \`/map\` | 그대로
- 구역 조회 | ZoneService | 수정
### 바뀌는 파일
- 서버 | ZoneService.java | 수정 | 동 조회를 더합니다
### 주의할 점
- 응답이 커질 수 있습니다`;

describe('설계안의 「한눈에」', () => {
  test('칸을 읽는다: 코드 안의 막대는 칸을 나누지 않고, 넘치는 칸은 마지막에 붙는다', () => {
    const g = glanceOf(GLANCE)!;
    expect(g.conclusion).toBe('동 하나만 크게 보는 화면을 만듭니다.');
    expect(g.changes[1]).toEqual({ what: '조건', now: '`a || b`', next: '`a | b` 하나만' });
    expect(g.screenName).toBe('동 상세 지도');
    expect(g.screen).toEqual([
      { place: '왼쪽', name: '레이어', kind: null, shape: '목록', items: ['정비사업', '용도지역'] },
      { place: '가운데', name: '지도', kind: '새로', shape: '지도', items: ['동 경계'] },
    ]);
    expect(g.flow.map((x) => x.kind)).toEqual(['그대로', '수정']);
    expect(g.files).toEqual([{ group: '서버', path: 'ZoneService.java', kind: '수정', what: '동 조회를 더합니다' }]);
    expect(g.cautions).toEqual(['응답이 커질 수 있습니다']);
    expect(g.rest).toEqual([]);
  });

  test('모양이 다른 묶음은 버리지 않고 글로 돌려주고, 「없음」은 뺀다', () => {
    const g = glanceOf(
      '### 결론\n고칩니다\n### 달라지는 점\n- a | b | c\n### 흐름\n1. 먼저\n### 화면\n- 구석 | 표 | 표 | x\n### 주의할 점\n없음\n### 참고\n글',
    )!;
    expect(g.flow).toEqual([]);
    expect(g.rest).toEqual([
      { title: '흐름', body: '1. 먼저' },
      { title: '화면', body: '- 구석 | 표 | 표 | x' },
      { title: '참고', body: '글' },
    ]);
    expect(g.cautions).toEqual([]);
  });

  test('화면: 이름과 모양이 바뀌거나 (새로) 가 줄 끝에 있어도 읽는다', () => {
    const g = glanceOf(
      '### 결론\n가\n### 달라지는 점\n- 가 | 나 | 다\n### 화면: 주문 검색\n- 아래 | 버튼 | 더 보기 | 다음 20건을 뒤에 붙이기 (새로)\n- 위 | 검색어 (수정) | 입력 | 검색어, 기간',
    );
    expect(g?.screen).toEqual([
      { place: '아래', name: '더 보기', kind: '새로', shape: '버튼', items: ['다음 20건을 뒤에 붙이기'] },
      { place: '위', name: '검색어', kind: '수정', shape: '입력', items: ['검색어', '기간'] },
    ]);
    expect(g?.rest).toEqual([]);
  });

  test('결론이나 달라지는 점이 없으면 그리지 않는다', () => {
    expect(glanceOf('')).toBeNull();
    expect(glanceOf('### 결론\n고칩니다')).toBeNull();
    expect(glanceOf('### 달라지는 점\n- a | b | c')).toBeNull();
  });
});

describe('확인 필요', () => {
  const ASK =
    '### 개수를 숨길까요?\n서울 전체 기준입니다.\n- 숨기기 (추천) | 잘못 읽지 않습니다\n- 세어 보이기 | 꺼진 것은 모릅니다\n### 이름은?\n- 가 | 1\n- 나 | 2';

  test('질문과 선택지를 읽고, 고르지 않으면 추천을 답으로 보낸다', () => {
    const q = questionsOf(ASK)!;
    expect(q.map((x) => x.title)).toEqual(['개수를 숨길까요?', '이름은?']);
    expect(q[0]!.why).toBe('서울 전체 기준입니다.');
    expect(q[0]!.options[0]).toEqual({ label: '숨기기', effect: '잘못 읽지 않습니다', recommended: true });
    expect(answersText(q, {})).toBe('확인 필요에 대한 답:\n- 개수를 숨길까요? → 숨기기');
    expect(answersText(q, { 0: 1, 1: 0 })).toBe('확인 필요에 대한 답:\n- 개수를 숨길까요? → 세어 보이기\n- 이름은? → 가');
    expect(answersText([q[1]!], {})).toBe('');
  });

  test('모양이 다르면 null: 글, 선택지 하나, 추천 둘', () => {
    for (const s of [
      '',
      '- 종료일을 포함할까요?',
      '앞글\n### q\n- a | 1\n- b | 2',
      '### q\n- a | 1',
      '### q\n- a (추천) | 1\n- b (추천) | 2',
      '### q\n글만',
    ]) {
      expect(questionsOf(s)).toBeNull();
    }
  });

  test('작업 유형의 이름', () => {
    expect(typeName('feature — 화면을 만듭니다')).toBe('기능 추가');
    expect(typeName('**fix** 고칩니다')).toBe('버그 수정');
    expect(typeName('모름')).toBeNull();
  });
});
