import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AutoGate } from '@forgestead/agent-core/auto/pace.ts';
import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { PeerOptions } from '@forgestead/agent-core/platform/peers.ts';
import { type FakeReply, type FakeRunner, fakeRunner, type FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';

import { createServices, type Services } from '../../src/boot/services.ts';
import { loadConfig } from '../../src/config/config.ts';
import { openVideoMemoryDatabase, type VideoDatabase } from '../../src/db/open.ts';
import type { RenderEpisode } from '../../src/lecture/lecture-handlers.ts';
import type { RenderThumbnails } from '../../src/render/thumbnail.ts';
import type { InspectEpisode } from '../../src/review/review-handler.ts';
import { CHECK_TOOL } from '../../src/tools/check-tools.ts';
import { KIT_TOOL } from '../../src/tools/kit-tools.ts';
import { REVIEW_TOOL } from '../../src/tools/review-tools.ts';
import { SHORT_TOOL } from '../../src/tools/short-tools.ts';
import { AUDIENCE_TOOL, STORY_TOOL } from '../../src/tools/story-tools.ts';
import type { FetchLike } from '../../src/youtube/google-oauth.ts';

export type Respond = (request: ClaudeRunRequest, tools: FakeTools) => FakeReply | void | Promise<FakeReply | void>;

export interface Harness extends Services {
  readonly home: string;
  readonly database: VideoDatabase;
  readonly runner: FakeRunner;
  close(): Promise<void>;
}

export interface HarnessOptions {
  /** 가짜 실행기의 응답(도구 호출 흉내). 없으면 아무 도구도 부르지 않고 끝난다. */
  readonly respond?: Respond;
  /** 내용 검증(`CHECK`)의 응답. 주지 않으면 지적 없이 통과한다. */
  readonly check?: Respond;
  /** 공개 준비(`PUBLISH`)의 응답. 주지 않으면 첫 장면으로 후보를 남긴다. */
  readonly kit?: Respond;
  /** 쇼츠(`SHORT`)의 응답. 주지 않으면 첫 3D 장면으로 만든다. */
  readonly short?: Respond;
  readonly renderThumbnails?: RenderThumbnails;
  /** 영상 검증(`REVIEW`)의 응답. 주지 않으면 지적 없이 통과한다. */
  readonly review?: Respond;
  /** 영상 검증의 정지 화면. 주지 않으면 장면마다 한 장이 있는 것으로 친다. */
  readonly inspectEpisode?: InspectEpisode;
  /** 편의 이야기를 짜는 응답. 주지 않으면 편의 제목을 첫 제목으로 짠다. */
  readonly story?: Respond;
  /** 시청자 점검의 응답. 주지 않으면 지적 없이 통과한다. */
  readonly audience?: Respond;
  /** 작업 줄을 돌린다(기본 false: 접수만 하고 돌리지 않는다). */
  readonly start?: boolean;
  readonly env?: Record<string, string>;
  /** 떠 있는 플랫폼 찾기. 주지 않으면 끈다. 켜는 시험은 0700 임시 알림 폴더를 준다. */
  readonly peers?: PeerOptions;
  /** 강의 영상 렌더링. 주지 않으면 렌더 작업이 브라우저를 띄우지 않고 실패한다(시험은 가짜를 넘긴다). */
  readonly renderEpisode?: RenderEpisode;
  /** Google API(유튜브) 가짜. 주지 않으면 부를 때 실패한다(시험은 실제 Google 을 부르지 않는다). */
  readonly fetch?: FetchLike;
  /** 통합 화면의 배분. 주지 않으면 막지 않는다. */
  readonly pace?: AutoGate;
}

/** 프롬프트에 실린 제목과 목표를 첫 후보로, 첫 장면을 바탕으로 후보를 남긴다. 다시 만들 부분만 받는 도구에는 그 칸만 준다. */
export async function fakeKit(req: ClaudeRunRequest, tools: FakeTools): Promise<void> {
  const sceneId = /^## ([^:\s]+)[^\n]*\((?:3D|평면)/m.exec(req.appendSystemPrompt ?? '')?.[1];
  const thumbs = !req.prompt.includes('제목 후보만') && sceneId !== undefined;
  const all = !req.prompt.includes('후보만');
  const line = (name: string) => new RegExp(`^- ${name}: (.+)$`, 'm').exec(req.appendSystemPrompt ?? '')![1]!;
  const first = line('제목\\(임시\\)');
  const again = all ? '' : ' 다시';
  const out = await tools.call(KIT_TOOL, {
    ...(thumbs
      ? {
          thumbnails: ['전부\n**사라진다**', '**340억**\n바이트', '전자를\n**가둔 방**'].map((text) => ({
            text,
            sceneId,
            beat: 1,
            why: '눈에 띕니다.',
          })),
        }
      : {}),
    ...(all || !thumbs
      ? { titles: [first, '둘째 제목', '셋째 제목'].map((t) => ({ title: `${t}${again}`, why: '궁금하게 합니다.' })) }
      : {}),
    ...(all ? { description: line('목표'), tags: ['RAM', 'SSD', '컴퓨터 구조'] } : {}),
  });
  if (out.isError) {
    throw new Error(`저장 실패: ${JSON.stringify(out)}`);
  }
}

/** 본편의 첫 3D 장면을 두 번 쓴 쇼츠. 샷은 그 장면의 첫 샷이다. */
export async function fakeShort(req: ClaudeRunRequest, tools: FakeTools): Promise<void> {
  const [, sceneId, shots] = /^## (\S+) \(3D [^\n]*\n\n- 쓸 수 있는 샷: ([^\n]+)/m.exec(req.appendSystemPrompt ?? '')!;
  const shot = shots!.split(', ')[0]!.replace(':N', ':1');
  const beat = (say: string) => ({ say, note: '예시', shot, overlay: null, hold: 2 });
  const out = await tools.call(SHORT_TOOL, {
    titles: ['짧은 제목', '다른 제목'].map((title) => ({ title, why: '짧습니다.' })),
    scenes: ['전원을 끄면 메모리에 있던 것은 전부 어디로 갈까요', '남은 것은 단 하나도 없고 모두 사라집니다'].map((say) => ({
      sceneId,
      beats: [beat(say), beat('왜 그런지는 본편에서 직접 들어가 봅니다 함께 가시죠')],
    })),
  });
  if (out.isError) {
    throw new Error(`저장 실패: ${JSON.stringify(out)}`);
  }
}

/** 편의 임시 제목을 그대로 첫 제목으로 쓴 이야기. */
export async function fakeStory(req: ClaudeRunRequest, tools: FakeTools, twist: string | null = '사실은 반대다.'): Promise<void> {
  const title = /제목 「(.+?)」/.exec(req.prompt)?.[1] ?? /"title":"([^"]+)"/.exec(req.prompt)![1]!;
  const out = await tools.call(STORY_TOOL, {
    question: '왜 그럴까?',
    twist,
    answer: '그래서 그렇다.',
    titles: [title, '둘째 이야기 제목', '셋째 이야기 제목'].map((t) => ({ title: t, why: '궁금합니다.' })),
    parts: ['hook', 'build', 'turn', 'end'].map((id) => ({ id, show: '장치가 보인다', say: `${id} ${'말'.repeat(150)}` })),
  });
  if (out.isError) {
    throw new Error(`저장 실패: ${JSON.stringify(out)}`);
  }
}

async function passAudience(_req: ClaudeRunRequest, tools: FakeTools): Promise<void> {
  await tools.call(AUDIENCE_TOOL, { summary: '끝까지 볼 것 같습니다.', findings: [] });
}

async function passCheck(_req: ClaudeRunRequest, tools: FakeTools): Promise<void> {
  await tools.call(CHECK_TOOL, { summary: '노트와 대조했습니다.', findings: [] });
}

async function passReview(req: ClaudeRunRequest, tools: FakeTools): Promise<void> {
  const seen = [...req.prompt.matchAll(/^## 장면 ([^:\n]+)/gm)].map((m) => ({ scene: m[1]!, what: '글과 그림' }));
  await tools.call(REVIEW_TOOL, { summary: '모두 봤습니다.', seen, findings: [], opinions: [] });
}

/** 브라우저 없이: 볼 장면의 박자마다 정지 화면이 있는 것으로 친다. */
export const fakeInspect: InspectEpisode = ({ visual, scenes }) =>
  Promise.resolve({
    stills: visual.scenes
      .filter((s) => scenes.has(s.id))
      .flatMap((s) => s.beats.map((_, k) => ({ scene: s.id, beat: k + 1, file: `review/${s.id}-${k + 1}.jpg` }))),
    findings: [],
    hints: [],
  });

/** 메모리 DB + 임시 홈 + core 가짜 실행기로 조립한 서비스. */
export function harness(options: HarnessOptions = {}): Harness {
  const home = mkdtempSync(join(tmpdir(), 'video-home-'));
  const database = openVideoMemoryDatabase();
  // 시험은 다른 제품을 찾지 않는다(사용자의 알림 폴더 ~/.forgestead/run 을 읽지도 쓰지도 않는다)
  const config = {
    ...loadConfig(options.env ?? {}, new Map(), home),
    peers: options.peers ?? { runDir: join(home, 'run'), enabled: false },
  };
  const check = options.check ?? passCheck;
  const review = options.review ?? passReview;
  const runner = fakeRunner((req, tools) =>
    req.allowedTools.includes(CHECK_TOOL)
      ? check(req, tools)
      : req.allowedTools.includes(REVIEW_TOOL)
        ? review(req, tools)
        : req.allowedTools.includes(KIT_TOOL)
          ? (options.kit ?? fakeKit)(req, tools)
          : req.allowedTools.includes(SHORT_TOOL)
            ? (options.short ?? fakeShort)(req, tools)
            : req.allowedTools.includes(STORY_TOOL)
              ? (options.story ?? fakeStory)(req, tools)
              : req.allowedTools.includes(AUDIENCE_TOOL)
                ? (options.audience ?? passAudience)(req, tools)
                : options.respond?.(req, tools),
  );
  const renderEpisode: RenderEpisode =
    options.renderEpisode ?? (() => Promise.reject(new Error('시험에는 렌더러가 없습니다(harness 의 renderEpisode).')));
  const fetcher: FetchLike = options.fetch ?? ((url) => Promise.reject(new Error(`시험에서 바깥 주소를 부르지 않습니다: ${url}`)));
  const services = createServices(config, database, {
    runClaude: runner.run,
    renderEpisode,
    renderThumbnails: options.renderThumbnails ?? (({ designs }) => Promise.resolve(designs.map((_, i) => `thumb-${i}.jpg`))),
    inspectEpisode: options.inspectEpisode ?? fakeInspect,
    fetch: fetcher,
    ...(options.pace ? { pace: options.pace } : {}),
  });
  if (options.start === true) {
    services.start();
  }
  return {
    ...services,
    home,
    database,
    runner,
    async close() {
      await services.stop();
      database.close();
      rmSync(home, { recursive: true, force: true });
    },
  };
}
