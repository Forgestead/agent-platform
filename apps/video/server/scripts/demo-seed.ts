import type { Services } from '../src/boot/services.ts';
import { tinyPdf } from '../test/support/fixtures.ts';

/**
 * 시연 서버의 예시 프로젝트 하나와 주제 후보. 분류(발표), 목표 길이(10분), 자료와 설명의 코멘트가 처음부터 화면에 보이게 한다.
 * 자료 분석은 가짜 Claude 가 바로 돈다. 빈 보드로 시작하려면 `VIDEO_AGENT_DEMO_SEED=0 bun run demo`.
 */
export function seedDemo(s: Services): void {
  s.topics.add({ title: 'RAID-1 미러링은 왜 용량을 반만 쓸까', note: '' }, 'PERSON');
  s.topics.add(
    { title: 'Docker 이미지 용량을 줄이는 네 가지 방법', note: '멀티 스테이지 빌드 위주. 대상은 배포를 처음 맡은 개발자' },
    'PERSON',
  );
  const p = s.projects.create('예시: 사내 기술 발표', { category: 'TALK', targetSec: 600 });
  const deck = s.assets.addMaterial(
    p.id,
    '발표자료.pdf',
    tinyPdf(['SpeedyBuild: builds 3x faster', 'Benchmark: 12 min -> 4 min on a 200k LOC repo', 'Install: curl -fsSL get.speedy.dev | sh']),
  );
  s.assets.setComment(deck.id, '2쪽 속도 비교 표를 꼭 써 줘');
  const brief = s.assets.writeBrief(
    p.id,
    '요청.md',
    [
      '# 발표 요청',
      '',
      '- 대상: 빌드가 느려 답답한 사내 개발자',
      '- 말투: 친근한 존댓말, 짧은 문장',
      '- 꼭 넣을 것: 속도 비교(12분 -> 4분), 설치 명령',
    ].join('\n'),
  );
  s.assets.setComment(brief.id, '말투는 참고만, 길이는 프로젝트의 목표 길이를 따른다');
}
