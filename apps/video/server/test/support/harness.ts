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
import { CHECK_TOOL } from '../../src/tools/check-tools.ts';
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

async function passCheck(_req: ClaudeRunRequest, tools: FakeTools): Promise<void> {
  await tools.call(CHECK_TOOL, { summary: '노트와 대조했습니다.', findings: [] });
}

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
  const runner = fakeRunner((req, tools) => (req.allowedTools.includes(CHECK_TOOL) ? check(req, tools) : options.respond?.(req, tools)));
  const renderEpisode: RenderEpisode =
    options.renderEpisode ?? (() => Promise.reject(new Error('시험에는 렌더러가 없습니다(harness 의 renderEpisode).')));
  const fetcher: FetchLike = options.fetch ?? ((url) => Promise.reject(new Error(`시험에서 바깥 주소를 부르지 않습니다: ${url}`)));
  const services = createServices(config, database, {
    runClaude: runner.run,
    renderEpisode,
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
