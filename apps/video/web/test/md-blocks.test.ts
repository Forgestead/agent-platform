import { describe, expect, test } from 'bun:test';

import { mdBlocks } from '../src/lib/md-blocks.ts';

describe('단계 문서(md)를 덩어리로 읽기', () => {
  test('제목, 목록, 번호 목록, 문단', () => {
    const md = [
      '# 기획 v2: 설치부터 첫 실행까지',
      '',
      '- 대상 시청자: 주니어',
      '- 길이: 3분',
      '',
      '## 핵심 메시지',
      '',
      '1. 설치는 한 줄',
      '2. 3배 빠르다',
      '',
      '구성 합계 3분 / 길이 3분',
    ].join('\n');
    expect(mdBlocks(md)).toEqual([
      { type: 'heading', level: 1, text: '기획 v2: 설치부터 첫 실행까지' },
      { type: 'list', ordered: false, items: ['대상 시청자: 주니어', '길이: 3분'] },
      { type: 'heading', level: 2, text: '핵심 메시지' },
      { type: 'list', ordered: true, items: ['설치는 한 줄', '3배 빠르다'] },
      { type: 'para', lines: ['구성 합계 3분 / 길이 3분'] },
    ]);
  });

  test('표: 구분 줄은 빼고, 칸 안의 `\\|` 는 글자 | 로 돌린다', () => {
    const md = ['| 번호 | 초 | 화면 | 메모 |', '|---|---|---|---|', '| 1 | 5 | A \\| B 나란히 |  |', '| 2 | 12.5 | 끝 | 로고 |'].join('\n');
    expect(mdBlocks(md)).toEqual([
      {
        type: 'table',
        head: ['번호', '초', '화면', '메모'],
        rows: [
          ['1', '5', 'A | B 나란히', ''],
          ['2', '12.5', '끝', '로고'],
        ],
      },
    ]);
  });

  test('구분 줄이 없는 | 줄은 표가 아니라 글 그대로 문단이다(둘째 줄을 구분 줄로 버리지 않는다)', () => {
    expect(mdBlocks('| a |\n| b |')).toEqual([
      { type: 'para', lines: ['| a |'] },
      { type: 'para', lines: ['| b |'] },
    ]);
    // 구분 줄이 있어야 표다
    expect(mdBlocks('| a |\n|---|\n| b |')).toEqual([{ type: 'table', head: ['a'], rows: [['b']] }]);
  });

  test('인용(내레이션): 이어진 줄은 한 덩어리, 빈 인용 줄은 빈 줄로', () => {
    const md = ['내레이션:', '', '> 안녕하세요.', '>', '> 오늘은 설치합니다.', '', '화면 글: (없음)'].join('\n');
    expect(mdBlocks(md)).toEqual([
      { type: 'para', lines: ['내레이션:'] },
      { type: 'quote', lines: ['안녕하세요.', '', '오늘은 설치합니다.'] },
      { type: 'para', lines: ['화면 글: (없음)'] },
    ]);
  });

  test('홀로 있는 CR 은 그 덩어리 안의 줄바꿈이다(내레이션 안의 CR 뒤 글이 인용 밖의 제목이 되지 않는다)', () => {
    const cr = String.fromCharCode(13);
    expect(mdBlocks(`> 첫 줄${cr}## 가짜 제목`)).toEqual([{ type: 'quote', lines: ['첫 줄\n## 가짜 제목'] }]);
    expect(mdBlocks(`문단${cr}| a |`)).toEqual([{ type: 'para', lines: ['문단\n| a |'] }]);
    // 한 줄로 그리는 제목, 목록, 표 칸에서는 공백이다
    expect(mdBlocks(`# 제목${cr}둘째`)).toEqual([{ type: 'heading', level: 1, text: '제목 둘째' }]);
    expect(mdBlocks(`- 항목${cr}이어짐`)).toEqual([{ type: 'list', ordered: false, items: ['항목 이어짐'] }]);
    expect(mdBlocks(`| 가 | 나${cr}다 |\n|---|---|\n| 1 | 2 |`)).toEqual([{ type: 'table', head: ['가', '나 다'], rows: [['1', '2']] }]);
    // CRLF 는 줄바꿈 하나
    expect(mdBlocks(`> 하나${cr}\n> 둘`)).toEqual([{ type: 'quote', lines: ['하나', '둘'] }]);
  });

  test('모르는 꼴은 문단으로 둔다(글을 버리지 않는다)', () => {
    expect(mdBlocks('#제목 아님\n-목록 아님')).toEqual([{ type: 'para', lines: ['#제목 아님', '-목록 아님'] }]);
    expect(mdBlocks('')).toEqual([]);
    expect(mdBlocks('\r\n# 윈도 줄바꿈\r\n')).toEqual([{ type: 'heading', level: 1, text: '윈도 줄바꿈' }]);
  });
});
