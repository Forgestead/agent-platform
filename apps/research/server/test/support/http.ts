import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { PeerOptions } from '@forgestead/agent-core/platform/peers.ts';
import { fakeRunner } from '@forgestead/agent-core/testing/fake-claude.ts';

import { createServices, type Services, type ServicesOptions } from '../../src/boot/services.ts';
import { type AppConfig, loadConfig } from '../../src/config/config.ts';
import { openResearchMemoryDatabase, type ResearchDb } from '../../src/db/open.ts';
import { createHandler } from '../../src/http/app.ts';
import type { PickFolder } from '../../src/project/pick-folder.ts';
import type { Address, Work } from '../../src/reference/address.ts';
import { type Downloaded, DownloadError } from '../../src/reference/download.ts';
import type { Respond } from './jobs.ts';

export const PORT = 8780;
export const BASE = `http://127.0.0.1:${PORT}`;

export interface HttpRig {
  readonly s: Services;
  readonly db: ResearchDb;
  /** 요청 하나. body 가 FormData 면 multipart, 객체면 JSON. */
  call(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Response>;
  /** JSON 응답을 읽는다(상태 코드 확인 포함). */
  json<T = unknown>(method: string, path: string, body?: unknown, status?: number): Promise<T>;
  respond(...replies: Respond[]): void;
  idle(): Promise<void>;
  /** 임시 연구 폴더(등록 전). */
  folder(name?: string): string;
  /** 연구 폴더를 만들어 API 로 등록한다. */
  project(name?: string): Promise<{ readonly id: number; readonly root: string }>;
  readonly staticDir: string;
  close(): Promise<void>;
}

export function httpRig(
  options: {
    readonly windows?: boolean;
    /** 폴더 선택 창. 주지 않으면 취소한 것으로 답한다(시험이 진짜 창을 띄우지 않게). */
    readonly pickFolder?: PickFolder;
    readonly sandboxMissing?: readonly string[];
    readonly download?: (url: string) => Promise<Downloaded>;
    readonly lookup?: (address: Address) => Promise<Work>;
    /** 떠 있는 플랫폼 찾기. 주지 않으면 끈다. 켜는 시험은 임시 알림 폴더를 준다. */
    readonly peers?: PeerOptions;
    /** 하네스의 git, GitHub, 실행 위치, CI 기다림 간격(시험이 바꾼다). */
    readonly exit?: (code: number) => void;
    /** 설정 일부를 바꾼다(예: `runMode`, `maintainRepoDir`). */
    readonly config?: Partial<AppConfig>;
    readonly harness?: Pick<
      ServicesOptions,
      'git' | 'gitHost' | 'executor' | 'probe' | 'runRetryMs' | 'runSampleMs' | 'ciPollMs' | 'ciTimeoutMs' | 'now' | 'pace'
    >;
  } = {},
): HttpRig {
  const database = openResearchMemoryDatabase();
  let replies: Respond[] = [];
  let used = 0;
  const runner = fakeRunner(async (request, tools) => {
    const reply = replies[Math.min(used, replies.length - 1)];
    used++;
    return reply === undefined ? undefined : reply(request, tools);
  });
  const dirs: string[] = [];
  const temp = (prefix: string) => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  };
  const staticDir = temp('ra-static-');
  mkdirSync(join(staticDir, 'app'));
  writeFileSync(join(staticDir, 'app', 'index.html'), '<!doctype html><title>Research Agent</title>');
  // 하네스의 작업 트리와 실행 로그는 임시 홈에(현재 폴더에 쓰지 않는다)
  const config: AppConfig = {
    ...loadConfig({}, new Map(), temp('ra-home-'), staticDir),
    model: 'haiku',
    // 시험은 다른 제품을 찾지 않는다(사용자의 알림 폴더 ~/.forgestead/run 을 읽지도 쓰지도 않는다)
    peers: options.peers ?? { runDir: join(staticDir, 'run'), enabled: false },
    ...options.config,
  };
  const s = createServices(config, database, {
    // 시험하는 PC 의 상태에 결과가 달라지지 않게 재지 않는다
    probe: () => Promise.resolve(null),
    ...options.harness,
    lookupPauseMs: 0,
    runClaude: runner.run,
    pickFolder: options.pickFolder ?? (async () => null),
    windows: () => options.windows === true,
    // 샌드박스 도구는 기본으로 있다고 본다(CI 의 Linux 에 bwrap 이 없어도 시험이 돌게)
    sandboxMissing: () => options.sandboxMissing ?? [],
    download:
      options.download ??
      (async () => {
        throw new DownloadError('시험: 내려받기 없음');
      }),
    // 시험은 밖에 묻지 않는다
    lookup:
      options.lookup ??
      (async () => {
        throw new InputError('시험: 서지 정보 묻기 없음');
      }),
  });
  s.jobs.start();
  const handler = createHandler(s, options.exit ?? (() => {}));
  const call: HttpRig['call'] = (method, path, body, headers = {}) => {
    const init: RequestInit = { method, headers: { host: `127.0.0.1:${PORT}`, ...headers } };
    if (body instanceof FormData) {
      init.body = body;
    } else if (body !== undefined) {
      init.body = JSON.stringify(body);
      (init.headers as Record<string, string>)['content-type'] = 'application/json';
    }
    return handler(new Request(`${BASE}${path}`, init));
  };
  return {
    s,
    db: database.db,
    staticDir,
    call,
    async json<T>(method: string, path: string, body?: unknown, status?: number): Promise<T> {
      const res = await call(method, path, body);
      const value = (await res.json()) as T;
      if (status !== undefined && res.status !== status) {
        throw new Error(`${method} ${path}: ${res.status} (기대 ${status}): ${JSON.stringify(value)}`);
      }
      return value;
    },
    respond(...next) {
      replies = next;
      used = 0;
    },
    async idle() {
      // 끝난 작업이 다음 바퀴를 부르고, 그 바퀴가 다시 작업을 넣는다
      for (let i = 0; i < 3; i++) {
        await s.jobs.queue.idle();
        await s.harness.loop.idle();
      }
      await s.jobs.queue.idle();
    },
    folder(name = 'study') {
      const dir = join(temp('ra-http-'), name);
      mkdirSync(dir);
      return dir;
    },
    async project(name = '시험 연구') {
      const dir = this.folder();
      const res = await call('POST', '/api/projects', { path: dir, name });
      const body = (await res.json()) as { project: { id: number; root: string } };
      return { id: body.project.id, root: body.project.root };
    },
    async close() {
      s.harness.close();
      await s.jobs.close();
      await s.harness.loop.idle();
      database.close();
      for (const d of dirs.splice(0)) {
        rmSync(d, { recursive: true, force: true });
      }
    },
  };
}
