/** 임시 홈에서 띄운 앱과 그 HTTP API. */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { listen } from '@forgestead/agent-core/http/listen.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';

import { createServices } from '../../src/boot/services.ts';
import { loadConfig } from '../../src/config/config.ts';
import { openDatabase } from '../../src/db/open.ts';
import { createHandler } from '../../src/http/app.ts';
import { github } from './fake-github.ts';
import { CONTEXT7, EFFORT, MODEL, REPO, RETRIES } from './options.ts';
import { root } from './remote.ts';

export const home = join(root, 'home');
mkdirSync(home);
const env = {
  ...cleanEnv(),
  // 시험 인스턴스: 다른 플랫폼(research·video)에 알리지도 찾지도 않는다
  FORGESTEAD_PEERS: 'off',
  ISSUE_ENABLED: 'true',
  ISSUE_PROJECTS: REPO,
  ISSUE_PREFETCH: 'false',
  ISSUE_AGENT_MODEL: MODEL,
  ISSUE_AGENT_EFFORT: EFFORT,
  ISSUE_VERIFY_MODEL: MODEL,
  ISSUE_VERIFY_EFFORT: EFFORT,
  ISSUE_VERIFY_MAX_RETRIES: RETRIES,
  WORKSPACE_MODEL: MODEL,
  WORKSPACE_EFFORT: 'low',
  CONTEXT7_ENABLED: String(CONTEXT7),
  GITHUB_TOKEN: 'smoke-token',
  GITHUB_API_URL: `http://127.0.0.1:${github.port}`,
};
export const database = openDatabase(home);
export const listener = listen(0);
export const config = { ...loadConfig(env, new Map(), home), port: listener.port };
let services = createServices(config, database);
await services.start();
listener.serve(createHandler(config, { status: services.status, routes: services.routes }));
export const BASE = `http://127.0.0.1:${config.port}`;

/**
 * 봇 재기동: 주기 작업을 멈추고 같은 DB 로 조립을 다시 한 뒤 기동 정리(`start`)를 돈다 — 실행 파일을 다시 띄운 것과 같은 길.
 * 화면 주소(포트)는 그대로 두고 요청 처리기만 바꾼다.
 */
export async function restart(): Promise<void> {
  await services.stop();
  services = createServices(config, database);
  await services.start();
  listener.serve(createHandler(config, { status: services.status, routes: services.routes }));
}

export const stopServices = () => services.stop();

export const failures: string[] = [];
export function check(name: string, ok: boolean, detail = ''): void {
  console.log(`  ${ok ? '확인' : '실패'}  ${name}${detail === '' ? '' : ` — ${detail}`}`);
  if (!ok) {
    failures.push(name);
  }
}

export async function api(method: string, path: string, form?: Record<string, string>, headers: Record<string, string> = {}): Promise<any> {
  const res = await fetch(BASE + path, { method, headers, body: form === undefined ? undefined : new URLSearchParams(form) });
  if (!res.ok) {
    throw new Error(`${method} ${path} → ${res.status}`);
  }
  return res.json();
}
