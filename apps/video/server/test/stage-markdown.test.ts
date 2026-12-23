import { describe, expect, test } from 'bun:test';

import type { PlanData, ScenesData } from '../src/api/stage-data.ts';
import { formatSeconds, stageFileName, stageMarkdown } from '../src/stage/markdown.ts';
import { timeScript } from '../src/stage/reading-time.ts';

const assets = new Map([
  [1, '기획서.pdf'],
  [2, 'deck.pptx'],
]);

describe('단계 문서', () => {
  test('파일 이름은 <단계>.v<판>.md', () => {
    expect(stageFileName('PLAN', 1)).toBe('plan.v1.md');
    expect(stageFileName('SCRIPT', 3)).toBe('script.v3.md');
    expect(stageFileName('SCENES', 2)).toBe('scenes.v2.md');
  });

  test('기획: 머리 칸, 핵심 메시지, 구성 표(쓸 자료 이름과 쪽)', () => {
    const plan: PlanData = {
      title: 'Bun 소개',
      audience: '웹 개발자',
      goal: '써 보게 한다',
      durationSec: 90,
      tone: '친근',
      keyMessages: ['빠르다', '하나로 된다'],
      sections: [
        { id: 'intro', name: '도입', seconds: 30, summary: '왜 | 필요한가', materials: [{ assetId: 1, page: 2 }] },
        {
          id: 'demo',
          name: '시연',
          seconds: 60,
          summary: '설치\n실행',
          materials: [
            { assetId: 2, page: null },
            { assetId: 9, page: 1 },
          ],
        },
      ],
    };
    expect(stageMarkdown('PLAN', 1, plan, assets)).toBe(
      [
        '# 기획 v1: Bun 소개',
        '',
        '- 대상 시청자: 웹 개발자',
        '- 목표: 써 보게 한다',
        '- 길이: 1분 30초',
        '- 말투: 친근',
        '',
        '## 핵심 메시지',
        '',
        '1. 빠르다',
        '2. 하나로 된다',
        '',
        '## 구성',
        '',
        '| # | 구성 | 초 | 요약 | 쓸 자료 |',
        '|---|---|---|---|---|',
        '| 1 | 도입 (intro) | 30 | 왜 \\| 필요한가 | 기획서.pdf p.2 |',
        '| 2 | 시연 (demo) | 60 | 설치 실행 | deck.pptx, 자료 #9 p.1 |',
        '',
        '구성 합계 1분 30초 / 길이 1분 30초',
        '',
      ].join('\n'),
    );
  });

  test('대본: 구성마다 내레이션 인용, 읽는 시간과 넘침', () => {
    const script = timeScript([{ id: 'intro', name: '도입', seconds: 1, narration: '안녕하세요 여러분\n반갑습니다', onScreenText: '' }]);
    const md = stageMarkdown('SCRIPT', 2, script, assets);
    expect(md).toContain('# 대본 v2');
    expect(md).toContain('## 1. 도입 (intro): 1초, 읽는 시간 1.9초 (넘침)');
    expect(md).toContain('> 안녕하세요 여러분\n> 반갑습니다');
    expect(md).toContain('화면 텍스트: (없음)');
  });

  test('장면: 장면 표(종류 이름, 자료 출처)', () => {
    const scenes: ScenesData = {
      scenes: [
        {
          no: 1,
          seconds: 5,
          visual: '로고',
          narration: '안녕',
          sources: [{ assetId: 2, page: 3 }],
          shot: 'GRAPHIC',
          note: '',
          sectionId: 'intro',
        },
      ],
      totalSec: 5,
    };
    const md = stageMarkdown('SCENES', 1, scenes, assets);
    expect(md).toContain('장면 1개, 모두 5초.');
    expect(md).toContain('| 1 | 5 | 그래픽·자막 | 로고 | 안녕 | deck.pptx p.3 |  |');
  });

  test('초 표기', () => {
    expect(formatSeconds(45)).toBe('45초');
    expect(formatSeconds(60)).toBe('1분');
    expect(formatSeconds(125.5)).toBe('2분 5.5초');
  });
});
