import { buildSearch, type SearchDoc } from '@forgestead/contract/build-search.ts';
import { type SearchResult, searchTerms } from '@forgestead/contract/search.ts';

import { type ProjectScreen, screenPath } from '../api/screens.ts';
import {
  type PlanData,
  type ScenesData,
  type ScriptData,
  STAGE_LABELS,
  type StageData,
  type StageName,
  STAGES,
} from '../api/stage-data.ts';
import type { Services } from '../boot/services.ts';
import type { ProjectRow } from '../db/schema.ts';
import { videoTitle } from '../lecture/episode-view.ts';
import { videoRoute } from '../project/progress.ts';
import { STAGE_SCREENS } from './status.ts';

/** 통합 화면의 전체 검색: 프로젝트, 자료와 설명, 기획과 대본과 장면(지금 버전), 재생목록의 영상, 채팅. */
export function shellSearch(s: Services, query: string): SearchResult {
  return buildSearch(query, searchTerms(query).length === 0 ? [] : s.projects.list().flatMap((p) => docsOf(s, s.projects.get(p.id))));
}

function docsOf(s: Services, p: ProjectRow): SearchDoc[] {
  const href = (screen: ProjectScreen): string => screenPath({ screen, projectId: p.id });
  const episodes = s.episodes.list(p.id);
  const home = href('playlist');
  const place = p.name;
  return [
    { id: `project-${p.id}`, kind: '프로젝트', title: p.name, place: p.course, href: home, at: p.createdAt, texts: [p.tags.join(', ')] },
    ...s.assets.list(p.id).map((a) => ({
      id: `asset-${a.id}`,
      kind: a.kind === 'BRIEF' ? '설명' : '자료',
      title: a.file,
      place,
      href: href('materials'),
      at: a.createdAt,
      texts: [
        a.comment,
        a.kind === 'BRIEF' ? s.assets.briefText(a) : null,
        a.analysis?.summary,
        a.analysis?.keyPoints.join('\n'),
        a.analysis?.usefulSpots.map((u) => u.note).join('\n'),
      ],
    })),
    ...STAGES.flatMap((stage) => {
      const version = s.stages.current(p.id, stage);
      return version === null
        ? []
        : [
            {
              id: `version-${version.id}`,
              kind: STAGE_LABELS[stage],
              title: `${p.name} ${STAGE_LABELS[stage]} v${version.version}`,
              place,
              href: href(STAGE_SCREENS[stage]),
              at: version.createdAt,
              texts: stageTexts(stage, version.data),
            },
          ];
    }),
    ...s.groups.list(p.id).map((g) => ({
      id: `group-${g.id}`,
      kind: '묶음',
      title: g.name,
      place,
      href: home,
      at: g.createdAt,
      texts: [],
    })),
    ...episodes.map((e) => ({
      id: `episode-${e.id}`,
      kind: '영상',
      title: videoTitle(e),
      place,
      href: screenPath(videoRoute(p.id, e, e.visual === null ? 'topic' : 'making')),
      at: e.uploadedAt ?? e.createdAt,
      texts: [e.goal, e.covers.join('\n'), e.visual?.scenes.flatMap((x) => [x.heading ?? '', ...x.beats.map((b) => b.say)]).join('\n')],
    })),
    // 채팅 패널이 보여 주는 만큼만 찾는다. `#chat` 은 패널을 연 채로 화면을 띄운다(web/src/chat/chat-store.ts)
    ...s.chat.turns(p.id).map((t) => ({
      id: `chat-${t.jobId}`,
      kind: '채팅',
      title: t.message,
      place,
      href: `${home}#chat`,
      at: new Date(t.createdAt),
      texts: [t.answer],
    })),
  ];
}

/** 단계 기록에서 사람이 읽는 글. 항목마다 나눠 두어 미리 보기가 걸린 항목을 보인다. */
function stageTexts(stage: StageName, data: StageData): string[] {
  switch (stage) {
    case 'PLAN': {
      const d = data as PlanData;
      return [d.title, d.goal, d.audience, d.tone, ...d.keyMessages, ...d.sections.map((x) => `${x.name}: ${x.summary}`)];
    }
    case 'SCRIPT':
      return (data as ScriptData).sections.flatMap((x) => [`${x.name}: ${x.narration}`, x.onScreenText]);
    case 'SCENES':
      return (data as ScenesData).scenes.map((x) => `장면 ${x.no}: ${[x.visual, x.narration, x.note].join('\n')}`);
  }
}
