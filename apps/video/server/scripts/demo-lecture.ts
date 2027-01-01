import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { FakeReply, FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';

import { groupNameFrom } from '../src/api/playlist.ts';
import type { ScriptData } from '../src/api/stage-data.ts';
import type { EpisodeVisual } from '../src/api/visual.ts';
import type { Services } from '../src/boot/services.ts';
import { CHECK_TOOL } from '../src/tools/check-tools.ts';
import { IDEA_TOOL } from '../src/tools/idea-tools.ts';
import { KIT_TOOL } from '../src/tools/kit-tools.ts';
import { lectureToolName } from '../src/tools/lecture-tools.ts';
import { NAME_TOOL } from '../src/tools/name-tools.ts';
import { REVIEW_TOOL } from '../src/tools/review-tools.ts';
import { SHORT_TOOL } from '../src/tools/short-tools.ts';
import { AUDIENCE_TOOL, STORY_TOOL } from '../src/tools/story-tools.ts';
import { fakeGoogle, type FakeUpload } from '../test/support/fake-google.ts';

/**
 * 시연 서버의 재생목록 부분. 가짜 Claude 는 주제 나누기와 영상 작업에 시료 화면 설계(`samples/raid-0.json`)를 남기고,
 * 렌더는 실제 렌더러(브라우저, ffmpeg 가 있으면)가 돈다. 유튜브는 가짜 Google 에 미리 연결해 둔다
 * (`VIDEO_AGENT_DEMO_YOUTUBE=0` 이면 연결하지 않는다).
 */
// 3D 장면은 `VIDEO_AGENT_DEMO_SAMPLE=worlds.json`
const SAMPLE = JSON.parse(
  readFileSync(join(import.meta.dir, 'samples', process.env.VIDEO_AGENT_DEMO_SAMPLE ?? 'raid-0.json'), 'utf8'),
) as EpisodeVisual;

/** 시청자 점검을 이미 한 번 한 영상 작업. 처음에만 지적을 남긴다. */
const watched = new Set<string>();

/** 재생목록의 작업이면 답하고, 아니면 null(다른 가짜가 답한다). */
export async function demoLecture(s: Services, req: ClaudeRunRequest, tools: FakeTools): Promise<FakeReply | null> {
  const allowed = new Set(req.allowedTools);
  if (allowed.has(CHECK_TOOL)) {
    req.onActivity?.('TEXT', '대본의 사실을 노트, 자료와 대조합니다.', null);
    await Bun.sleep(600);
    // 프로젝트의 처음 두 검증에만 지적을 남긴다
    const item = /^## ([^:]+): .+\n\n내레이션: ([^.]+\.)/m.exec(req.prompt);
    const first = s.jobs.list({ scope: basename(req.cwd), kinds: ['CHECK'] }).length <= 2;
    const findings =
      item === null || !first
        ? []
        : [
            {
              item: item[1]!,
              quote: item[2]!,
              verdict: 'UNSUPPORTED',
              reason: '설명과 자료에 이 말을 뒷받침하는 곳이 없습니다.',
              source: 'briefs/ 전체',
              suggestion: '근거가 있는 표현으로 바꾸거나 뺍니다.',
            },
          ];
    await tools.call(CHECK_TOOL, { summary: '설명과 자료를 읽고 문장마다 대조했습니다.', findings });
    return { sessionId: `demo-check-${basename(req.cwd)}`, text: '검증 결과를 남겼습니다.' };
  }
  if (allowed.has(REVIEW_TOOL)) {
    req.onActivity?.('TEXT', '정지 화면을 하나씩 확인합니다.', null);
    await Bun.sleep(600);
    const seen = [...req.prompt.matchAll(/^## 장면 ([^:\n]+)/gm)].map((m) => ({ scene: m[1]!, what: '도식과 글' }));
    await tools.call(REVIEW_TOOL, {
      summary: '정지 화면을 모두 확인했습니다.',
      seen,
      // 시료는 고쳐 써도 그대로라, 두 번 반영한 뒤 사람이 정하는 화면을 볼 수 있다
      findings: [
        {
          scene: seen[0]!.scene,
          beat: 1,
          kind: 'UNREADABLE',
          reason: '오른쪽 설명 글이 작아 휴대폰에서 읽기 어렵습니다(예시).',
          suggestion: '글을 두 줄로 줄이고 크게 적습니다.',
        },
      ],
      opinions: [{ scene: null, text: '첫 장면에 놀라운 숫자를 먼저 보이면 더 붙잡을 수 있습니다(예시).' }],
    });
    return { sessionId: `demo-review-${basename(req.cwd)}`, text: '영상 검증 결과를 남겼습니다.' };
  }
  if (allowed.has(KIT_TOOL)) {
    req.onActivity?.('TEXT', '눈에 띄는 장면을 고르고 제목을 씁니다.', null);
    await Bun.sleep(600);
    const ids = [...(req.appendSystemPrompt ?? '').matchAll(/^## ([^:\s]+)[^\n]*\((?:3D|평면)/gm)].map((m) => m[1]!);
    const why = ['가장 큰 장면이라 작은 크기에서도 보입니다(예시).', '숫자로 궁금하게 합니다(예시).', '물음으로 제목과 이어집니다(예시).'];
    const thumbs = ids.length > 0 && !req.prompt.includes('제목 후보만');
    const titles = !req.prompt.includes('썸네일 후보만');
    const out = await tools.call(KIT_TOOL, {
      ...(thumbs
        ? {
            thumbnails: ['디스크 둘\n**두 배 속도**', '**하나만**\n죽어도?', '줄무늬의\n**비밀**'].map((text, i) => ({
              text,
              sceneId: ids[(i + 1) % ids.length]!,
              beat: 1,
              why: why[i],
            })),
          }
        : {}),
      ...(titles
        ? {
            titles: ['디스크를 묶으면 왜 빨라질까?', '디스크 하나가 죽는 순간 벌어지는 일', 'RAID-0 쉽게 이해하기'].map((title, i) => ({
              title,
              why: why[i],
            })),
          }
        : {}),
      ...(titles && !req.prompt.includes('후보만')
        ? {
            description: '디스크 여러 개를 하나처럼 쓰면 왜 빨라질까요? 줄무늬 배치를 그림으로 봅니다.',
            tags: ['RAID', 'RAID-0', '저장장치'],
          }
        : {}),
    });
    return { sessionId: `demo-kit-${basename(req.cwd)}`, text: out.isError ? JSON.stringify(out) : '후보를 남겼습니다.' };
  }
  if (allowed.has(SHORT_TOOL)) {
    req.onActivity?.('TEXT', '본편에서 가장 놀라운 것을 고릅니다.', null);
    await Bun.sleep(600);
    const scenes = [...(req.appendSystemPrompt ?? '').matchAll(/^## (\S+) \(3D [^\n]*\n\n- 쓸 수 있는 샷: ([^\n]+)/gm)].slice(0, 3);
    const says = [
      ['지금 전원을 끄면, 메모리는 어떻게 될까요?', '전부 날아갑니다.'],
      ['그런데 저장장치는, 멀쩡합니다.', '전기가 없어도 남기 때문이죠.'],
      ['비밀은 이 작은 방입니다.', '이 방 속은, 본편에서 직접 들어가 봅니다.'],
    ];
    const punch = ['전원 OFF', '전부 사라진다', '멀쩡하다', '왜 남을까', '가둔 방', '본편에서'];
    const out = await tools.call(SHORT_TOOL, {
      titles: ['전원 끄면 메모리에서 벌어지는 일', '340억 바이트가 사라지는 순간'].map((title) => ({
        title,
        why: '첫 문장과 이어집니다(예시).',
      })),
      scenes: scenes.map(([, sceneId, shots], i) => ({
        sceneId,
        beats: says[i]!.map((say, k) => ({
          say,
          note: k === 0 ? '바로 묻습니다(예시)' : '답합니다(예시)',
          shot: shots!.split(', ')[k]!.replace(':N', ':1'),
          overlay: { kind: 'punch', text: punch[i * 2 + k], sub: null, tone: k === 0 ? null : 'red' },
          hold: 1,
        })),
      })),
    });
    return { sessionId: `demo-short-${basename(req.cwd)}`, text: out.isError ? JSON.stringify(out) : '쇼츠를 남겼습니다.' };
  }
  if (allowed.has(IDEA_TOOL)) {
    req.onActivity?.('TEXT', '지난 영상의 성과를 보고 다음 주제를 찾습니다.', null);
    await Bun.sleep(1500);
    const evidence = '「RAID-0」 영상의 시청 비율이 42% 지점에서 크게 줄었습니다(예시).';
    await tools.call(IDEA_TOOL, {
      ideas: [
        { title: 'RAID 5 패리티를 그림으로 이해하기', note: '디스크 하나가 고장 나도 복구되는 과정을 보입니다.', evidence },
        { title: '주소 계산만 3분에 끝내기', note: '많이 나간 구간을 짧게 다시 설명합니다.', evidence },
      ],
    });
    return { sessionId: 'demo-ideas', text: '후보 2개를 남겼습니다.' };
  }
  if (allowed.has(lectureToolName('save_topics'))) {
    req.onActivity?.('TEXT', '자료를 읽고 사람들이 궁금해할 주제를 찾습니다.', null);
    await Bun.sleep(600);
    await tools.call(lectureToolName('save_topics'), {
      episodes: [
        {
          title: '디스크 두 개를 묶으면 왜 두 배 빨라질까?',
          goal: '디스크를 묶는 까닭과 줄무늬 배치를 안다.',
          covers: ['RAID-0'],
          targetSec: 180,
        },
        {
          title: '내 파일은 어느 디스크에 들어 있을까?',
          goal: '논리 블록이 어느 디스크 어디로 가는지 계산한다.',
          covers: ['RAID-0'],
          targetSec: 180,
        },
      ],
    });
    return { sessionId: `demo-topics-${basename(req.cwd)}`, text: '영상 둘로 나눴습니다.' };
  }
  if (allowed.has(NAME_TOOL)) {
    req.onActivity?.('TEXT', '영상들을 꿰는 주제를 찾습니다.', null);
    await Bun.sleep(600);
    await tools.call(NAME_TOOL, {
      names: [
        { name: '그림으로 보는 컴퓨터 저장장치', why: '무엇을 다루는지 바로 보입니다(예시).' },
        { name: '내 컴퓨터가 느린 진짜 이유', why: '겪어 본 문제라 눌러 보게 합니다(예시).' },
        { name: '데이터는 어디에 살까?', why: '물음으로 궁금하게 합니다(예시).' },
      ],
    });
    return { sessionId: `demo-names-${basename(req.cwd)}`, text: '이름 후보 3개를 남겼습니다.' };
  }
  if (allowed.has(STORY_TOOL)) {
    req.onActivity?.('TEXT', '질문, 반전, 결론을 먼저 정합니다.', null);
    await Bun.sleep(600);
    const says = [
      '디스크 두 개를 샀습니다. 그런데 속도가 두 배가 됩니다. 같은 디스크인데, 왜 빨라질까요?',
      '하나가 일하는 동안, 나머지 하나는 놀고 있었습니다. 블록을 번갈아 놓으면 둘이 동시에 움직입니다.',
      '그럼 백 개를 묶으면 좋을까요? 여기서 함정이 나옵니다. 하나만 고장 나도, 전부 잃습니다.',
      '빨라진 만큼 위험해진 겁니다. 속도는 얻고, 안전은 내준 거래. 이것이 레이드 제로입니다.',
    ];
    const out = await tools.call(STORY_TOOL, {
      question: '같은 디스크 두 개를 묶으면 왜 두 배로 빨라질까?',
      twist: '빨라진 만큼 위험해진다. 하나만 고장 나도 전부 잃는다.',
      answer: 'RAID-0은 안전을 내주고 속도를 얻는 거래다.',
      titles: [
        { title: '디스크 두 개를 묶으면 왜 두 배 빨라질까?', why: '누구나 해 볼 만한 질문입니다(예시).' },
        { title: '디스크 하나가 죽자 전부 사라졌다', why: '사건으로 궁금하게 합니다(예시).' },
        { title: '속도 2배의 대가', why: '짧고 반전을 암시합니다(예시).' },
      ],
      parts: ['hook', 'stripe', 'trap', 'deal'].map((id, i) => ({ id, show: '디스크 두 개가 나란히 돈다', say: `${says[i]} `.repeat(4) })),
    });
    return { sessionId: `demo-story-${basename(req.cwd)}`, text: out.isError ? JSON.stringify(out) : '이야기를 남겼습니다.' };
  }
  if (allowed.has(AUDIENCE_TOOL)) {
    req.onActivity?.('TEXT', '처음 보는 사람으로 읽어 봅니다.', null);
    await Bun.sleep(600);
    const job = `${req.cwd}#${s.jobs.list({ scope: basename(req.cwd), kinds: ['EPISODE'], statuses: ['RUNNING'] })[0]?.id}`;
    const first = !watched.has(job);
    watched.add(job);
    await tools.call(AUDIENCE_TOOL, {
      summary: '디스크를 묶으면 왜 빨라지는지 물었고, 속도와 안전의 거래라는 답을 들었습니다. 끝까지 볼 것 같습니다(예시).',
      findings: first
        ? [
            {
              part: 'stripe',
              quote: '블록을 번갈아 놓으면 둘이 동시에 움직입니다.',
              kind: 'LOST',
              reason: '블록이 무엇인지 모르는 채로 넘어갑니다(예시).',
              suggestion: '파일을 조각내는 장면을 먼저 보여 줍니다(예시).',
            },
          ]
        : [],
    });
    return { sessionId: `demo-audience-${basename(req.cwd)}`, text: '시청자 점검을 남겼습니다.' };
  }
  if (allowed.has(lectureToolName('save_episode_visual'))) {
    const title = (/- title 은 「(.+?)」 그대로/.exec(req.prompt) ?? /「(.+?)」/.exec(req.prompt))?.[1] ?? SAMPLE.title;
    // 승인한 대본으로 만드는 영상이면 그 대본의 말을 그대로 담는다
    const single = req.prompt.startsWith('승인한 대본');
    const script = single ? (s.stages.approved(Number(basename(req.cwd)), 'SCRIPT')?.data as ScriptData | undefined) : undefined;
    req.onActivity?.('TEXT', `「${title}」 ${single ? '화면을 구성합니다.' : '대본과 화면을 씁니다.'}`, null);
    await Bun.sleep(600);
    const scenes = script === undefined ? SAMPLE.scenes : scriptScenes(script);
    const out = await tools.call(lectureToolName('save_episode_visual'), { scenes, title });
    return { sessionId: `demo-episode-${basename(req.cwd)}`, text: out.isError ? JSON.stringify(out) : '화면 설계를 남겼습니다.' };
  }
  return null;
}

/** 구성마다 장면 하나: 구성 이름과 화면 텍스트를 상자로 보이고, 내레이션을 문장마다 박자로 나눈다. */
function scriptScenes(script: ScriptData) {
  return script.sections.map((sec) => ({
    id: sec.id,
    heading: sec.name,
    elements: [
      {
        id: 'main',
        kind: 'box',
        at: [2, 2.5],
        size: [12, 2.4],
        label: sec.onScreenText === '' ? sec.name : sec.onScreenText,
        tone: 'blue',
      },
    ],
    beats: sec.narration
      .split(/(?<=[.?!])\s+/)
      .filter((say) => say !== '')
      .map((say, i) => ({ say, show: i === 0 ? ['main'] : [] })),
  }));
}

/** 유튜브에서 직접 올린 영상의 예시. */
const DEMO_UPLOADS: readonly FakeUpload[] = Array.from({ length: 34 }, (_, i) => {
  const kinds = ['빌드 도구 비교', '개발 환경 소개', '주간 회고', '코드 리뷰 요령'];
  return {
    id: `demo-upload-${i + 1}`,
    snippet: {
      title: `${kinds[i % kinds.length]} #${34 - i}`,
      publishedAt: new Date(Date.now() - (i + 1) * 12 * 86_400_000).toISOString(),
    },
    status: { privacyStatus: i === 0 ? 'private' : i % 9 === 4 ? 'unlisted' : 'public', uploadStatus: i === 0 ? 'uploaded' : 'processed' },
    statistics: { viewCount: String(120 + ((i * 7919) % 4800)), likeCount: String(4 + ((i * 31) % 90)) },
    contentDetails: { duration: `PT${3 + (i % 11)}M${(i * 17) % 60}S` },
  };
});

/** 시연용 가짜 Google(`createServices` 의 fetch). */
export function demoGoogle() {
  return fakeGoogle([], DEMO_UPLOADS);
}

/**
 * 재생목록 예시와 가짜 유튜브 연결: 묶음 하나는 만들 영상을 고르는 중이고, 직접 적은 주제가 하나 있다.
 * 말하기 속도 5 는 시료 설계(712자)가 목표 3분에 들게 하려는 것이다.
 */
export async function seedLecture(s: Services): Promise<void> {
  const p = s.projects.create('예시: 컴퓨터 저장장치 이야기', { speechRate: 5 });
  s.projects.setLectureSettings(p.id, { approveTopics: true });
  const note = s.assets.writeBrief(
    p.id,
    '03-raid.md',
    '# 3주차: RAID 의 원리\n\n## RAID-0\n\n디스크 여러 개를 줄무늬로 묶어 하나처럼 쓴다.',
  );
  const group = s.groups.create(p.id, groupNameFrom(note.file, s.assets.briefText(note)));
  s.groups.take(group.id, [note.id]);
  const topic = { covers: ['RAID-0'], targetSec: 180 };
  s.episodes.saveTopics(group.id, [
    { ...topic, title: '디스크 두 개를 묶으면 왜 두 배 빨라질까?', goal: '디스크를 묶는 까닭과 줄무늬 배치를 안다.' },
    { ...topic, title: '내 파일은 어느 디스크에 들어 있을까?', goal: '논리 블록이 어느 디스크 어디로 가는지 안다.' },
    { ...topic, title: '디스크 하나가 죽으면 벌어지는 일', goal: '줄무늬 배치가 왜 위험한지 안다.' },
  ]);
  s.episodes.addTopic(p.id, 'SSD 는 왜 오래 쓰면 느려질까?\n쓰기 횟수와 빈 블록 정리를 중심으로');
  if (process.env.VIDEO_AGENT_DEMO_YOUTUBE !== '0' && s.config.youtube !== null) {
    const state = new URL(s.youtube.startConnect()).searchParams.get('state')!;
    await s.youtube.finishConnect('demo-code', state);
  }
}
