import { describe, expect, test } from 'bun:test';

import { chapters } from '../src/lib/chapters.ts';

describe('유튜브 챕터 글', () => {
  test('구성마다 「시작 시각 이름」 한 줄, 첫 줄은 0:00', () => {
    const c = chapters([
      { name: '도입', seconds: 15 },
      { name: '문제', seconds: 30 },
      { name: '설치', seconds: 45 },
      { name: '시연', seconds: 70 },
      { name: '마무리', seconds: 20 },
    ]);
    expect(c.lines).toEqual(['0:00 도입', '0:15 문제', '0:45 설치', '1:30 시연', '2:40 마무리']);
    expect(c.text).toBe('0:00 도입\n0:15 문제\n0:45 설치\n1:30 시연\n2:40 마무리');
    expect(c.warnings).toEqual([]);
  });

  test('1시간을 넘으면 h:mm:ss, 0.1초는 버린다', () => {
    const c = chapters([
      { name: '가', seconds: 3599.5 },
      { name: '나', seconds: 12.4 },
      { name: '다', seconds: 10 },
    ]);
    expect(c.lines).toEqual(['0:00 가', '59:59 나', '1:00:11 다']);
  });

  test('이름의 줄바꿈과 이어진 공백은 한 칸으로, 빈 이름은 「구성 N」으로', () => {
    const c = chapters([
      { name: ' 도입\n인사 ', seconds: 20 },
      { name: '  ', seconds: 20 },
      { name: '끝', seconds: 20 },
    ]);
    expect(c.lines).toEqual(['0:00 도입 인사', '0:20 구성 2', '0:40 끝']);
  });

  test('구성이 3개 미만이면 알린다(글은 만든다)', () => {
    const c = chapters([
      { name: '도입', seconds: 30 },
      { name: '본론', seconds: 90 },
    ]);
    expect(c.lines).toEqual(['0:00 도입', '0:30 본론']);
    expect(c.warnings).toEqual(['구성이 2개입니다(챕터는 3개부터).']);
  });

  test('10초 미만 구성이 있으면 어느 구성인지 알린다', () => {
    const c = chapters([
      { name: '도입', seconds: 5 },
      { name: '본론', seconds: 90 },
      { name: '맺음', seconds: 9.9 },
      { name: '끝', seconds: 10 },
    ]);
    expect(c.warnings).toEqual(['10초보다 짧은 구성이 있습니다: 도입(5초), 맺음(9.9초).']);
  });

  test('구성이 없으면 빈 글과 알림', () => {
    const c = chapters([]);
    expect(c.text).toBe('');
    expect(c.warnings).toEqual(['구성이 0개입니다(챕터는 3개부터).']);
  });
});
