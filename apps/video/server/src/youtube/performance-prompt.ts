import type { EpisodeRow } from '../db/schema.ts';
import { videoTitle } from '../lecture/episode-view.ts';
import { formatSeconds } from '../stage/markdown.ts';
import { performanceView } from './performance-service.ts';

/** 시작한 지 이만큼 지난 자리에 남아 있는 비율을 적는다(초). */
const HOOK_SEC = 30;
/** 조회가 이보다 적으면 우연일 수 있다고 알린다. */
const FEW_VIEWS = 100;

const percent = (ratio: number) => `${Math.round(ratio * 100)}%`;

/** 기획, 주제 나누기, 주제 후보의 프롬프트에 싣는 지난 영상의 성과. 읽은 것이 없으면 빈 목록이다. */
export function performanceBlock(rows: readonly EpisodeRow[]): string[] {
  const lines = rows.flatMap((row) => {
    const p = performanceView(row);
    if (p === null) {
      return [];
    }
    const where = (at: number) => (p.videoSec === null ? `영상의 ${percent(at)} 지점` : formatSeconds(Math.round(at * p.videoSec)));
    const facts = [
      p.videoSec === null ? null : `길이 ${formatSeconds(Math.round(p.videoSec))}`,
      `조회 ${p.views}`,
      `좋아요 ${p.likes}`,
      p.avgViewPct === null ? '시청 비율 집계 전' : `평균 시청 비율 ${Math.round(p.avgViewPct)}%`,
    ];
    const hook = p.videoSec === null || p.videoSec <= HOOK_SEC ? undefined : p.retention?.find((x) => x.at * p.videoSec! >= HOOK_SEC);
    return [
      `- 「${videoTitle(row)}」: ${facts.filter((f) => f !== null).join(', ')}`,
      ...(hook === undefined ? [] : [`  - 시작 ${HOOK_SEC}초 뒤 시청: ${percent(hook.watch)}`]),
      ...p.drops.map(
        (d) =>
          `  - 많이 나간 구간: ${where(d.from.at)}~${where(d.to.at)}(${percent(d.from.watch)}에서 ${percent(d.to.watch)}로)${d.chapter === null ? '' : `, 챕터 「${d.chapter}」`}`,
      ),
    ];
  });
  return lines.length === 0
    ? []
    : [
        '## 이 채널의 지난 영상 성과(유튜브 통계)',
        '',
        `- 주제, 길이, 도입, 설명 순서를 정할 때 근거로 삼는다. 조회가 ${FEW_VIEWS} 미만이면 우연일 수 있으니 단정하지 않는다.`,
        '- 숫자는 무엇이 일어났는지만 말한다. 왜 나갔는지는 추측이므로 추측이라고 적는다.',
        '- 사람이 쓴 설명과 다르면 설명을 따른다. 이 숫자를 영상의 내용으로 쓰지 않는다.',
        '',
        ...lines,
      ];
}
