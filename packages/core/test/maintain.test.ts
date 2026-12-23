import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

import type { MaintainChange } from '../src/api/maintain.ts';
import { mergeDisallowed } from '../src/claude/denied-tools.ts';
import { AgentError, UsageLimitError } from '../src/claude/types.ts';
import { maintainRoutes } from '../src/http/maintain-routes.ts';
import { errorResponse } from '../src/http/respond.ts';
import { MaintainService } from '../src/maintain/service.ts';
import { MAINTAIN_DENIED, maintainPrompt, maintainTools } from '../src/maintain/session.ts';
import { deniedReason, fakeRunner } from '../src/testing/fake-claude.ts';
import { openMaintainDatabase } from './support/maintain-db.ts';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function repoDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'maintain-'));
  made.push(dir);
  mkdirSync(join(dir, '.git'));
  mkdirSync(join(dir, 'server', 'src'), { recursive: true });
  mkdirSync(join(dir, '.claude', 'rules'), { recursive: true });
  writeFileSync(join(dir, 'server', 'src', 'main.ts'), '');
  writeFileSync(join(dir, 'server', 'package.json'), '{"name":"x-agent-server"}');
  writeFileSync(join(dir, 'CLAUDE.md'), '# 규칙\n시험을 먼저 쓴다.');
  writeFileSync(join(dir, '.claude', 'rules', 'web.md'), '');
  return dir;
}

interface RigOptions {
  readonly respond?: Parameters<typeof fakeRunner>[0];
  readonly home?: string;
  readonly supervised?: boolean;
  readonly changed?: boolean;
}

async function rig(o: RigOptions = {}) {
  const database = await openMaintainDatabase();
  const runner = fakeRunner(o.respond);
  const limits: Date[] = [];
  const home = o.home ?? repoDir();
  const make = () =>
    new MaintainService({
      db: database.db,
      run: (request) => runner.run(request),
      appName: 'X Agent',
      serverPackage: 'x-agent-server',
      home,
      repoDir: null,
      repoEnvKey: 'X_AGENT_MAINTAIN_REPO_DIR',
      port: 8999,
      model: 'sonnet',
      effort: null,
      program: { startedAt: 0, builtAt: () => 1, changed: () => o.changed === true },
      supervised: o.supervised === true,
      limitedUntil: () => limits.at(-1) ?? null,
      onLimit: (until) => void limits.push(until),
      git: async (_repo, _ms, args) => ({ exit: 0, out: args[0] === 'status' ? '## main...origin/main\n M a.ts' : 'abc 제목', err: '' }),
    });
  return { database, runner, limits, home, make, service: make() };
}

/** 풀어 줄 때까지 멈춰 있는 응답. 중단하면 실행기처럼 던진다. */
function held() {
  let release: () => void = () => {};
  const gate = new Promise<void>((done) => {
    release = done;
  });
  const respond: Parameters<typeof fakeRunner>[0] = async (request) => {
    await Promise.race([
      gate,
      new Promise((_, reject) =>
        request.signal!.addEventListener('abort', () => reject(new AgentError('claude(agent) 중단됨', { aborted: true }))),
      ),
    ]);
  };
  return { respond, release: () => release() };
}

describe('요청과 대화', () => {
  test('요청을 처리하고 답을 남긴다. 이어 보내면 같은 세션을 잇는다', async () => {
    const { service, runner, home } = await rig({ respond: () => ({ text: ' 고쳤습니다. ', turns: 3 }) });
    const states: string[] = [];
    service.changes.subscribe((c: MaintainChange) => void (c.kind === 'turn' && states.push(c.turn.state)));
    const first = service.submit('  버그를 고쳐 줘 ');
    await service.idle();
    expect(states).toEqual(['NEW', 'RUNNING', 'DONE']);
    expect(service.thread(first.threadId).turns[0]).toMatchObject({ question: '버그를 고쳐 줘', answer: '고쳤습니다.', turns: 3 });

    service.submit('커밋해 줘', first.threadId, 'opus');
    await service.idle();
    const [a, b] = runner.requests;
    expect(a).toMatchObject({ cwd: home, model: 'sonnet', permissionMode: 'acceptEdits' });
    expect(b!.model).toBe('opus');
    expect(b!.resumeSessionId).toBeTruthy();
    const overview = service.overview();
    expect(overview.enabled && overview.threads).toMatchObject([{ id: first.id, turns: 2, title: '버그를 고쳐 줘', state: 'DONE' }]);
  });

  test('한 번에 한 요청만 받고, 중단하면 ABORTED 로 닫는다', async () => {
    const { service } = await rig({ respond: held().respond });
    const t = service.submit('오래 걸리는 일');
    expect(service.busy()).toBe(true);
    expect(() => service.submit('둘째')).toThrow('이전 요청을 처리하는 중입니다');
    expect(await service.push()).toMatchObject({ ok: false });
    expect(service.abort(t.id).ok).toBe(true);
    await service.idle();
    expect(service.busy()).toBe(false);
    expect(service.thread(t.id).turns[0]!.state).toBe('ABORTED');
    expect(service.abort(t.id)).toEqual({ ok: false, result: '이미 끝난 요청입니다.' });
  });

  test('이어 쓸 세션이 없어졌으면 새 세션으로 다시 돈다', async () => {
    const { service, runner } = await rig({
      respond: (request) => {
        if (request.resumeSessionId != null) {
          throw new AgentError('claude(agent) 실패: No conversation found');
        }
      },
    });
    const t = service.submit('하나');
    await service.idle();
    service.submit('둘', t.id);
    await service.idle();
    expect(runner.requests).toHaveLength(3);
    const thread = service.thread(t.id);
    expect(thread.turns[1]!.state).toBe('DONE');
    expect(thread.activity.map((a) => a.kind)).toEqual(['INFO']);
  });

  test('한도에 걸리면 제품에 알리고 다음 요청을 받지 않는다', async () => {
    const until = new Date(Date.now() + 60_000);
    const { service, limits } = await rig({
      respond: () => {
        throw new UsageLimitError('한도', until, 0);
      },
    });
    const t = service.submit('하나');
    await service.idle();
    expect(service.thread(t.id).turns[0]).toMatchObject({ state: 'FAILED' });
    expect(limits).toEqual([until]);
    expect(() => service.submit('둘')).toThrow('사용량 한도');
  });

  test('다시 띄우면 끝나지 않은 요청을 닫고, 그 대화를 같은 세션으로 잇는다', async () => {
    const h = held();
    const { service, make, runner } = await rig({ respond: h.respond });
    const t = service.submit('하나');
    const next = make();
    next.start();
    expect(next.thread(t.id).turns[0]).toMatchObject({ state: 'FAILED' });
    h.release();
    await service.idle();
    next.submit('이어서', t.id);
    await next.idle();
    expect(runner.requests[1]!.resumeSessionId).toBeTruthy();
  });

  test('끄면 도는 세션을 멈추고 새 요청을 받지 않는다', async () => {
    const { service } = await rig({ respond: held().respond });
    const t = service.submit('하나');
    await service.close();
    expect(service.thread(t.id).turns[0]!.error).toContain('플랫폼을 꺼서 중단했습니다');
    expect(() => service.submit('둘')).toThrow('종료하는 중');
  });
});

describe('상태', () => {
  test('저장소가 없으면 꺼져 있고 이유를 준다', async () => {
    const { service } = await rig({ home: '/nowhere/server' });
    expect(service.overview()).toMatchObject({ enabled: false });
    expect(await service.status()).toMatchObject({ enabled: false });
    expect(() => service.submit('하나')).toThrow('X_AGENT_MAINTAIN_REPO_DIR');
  });

  test('프로그램이 바뀌면 감시자가 있을 때만 버튼으로 재시작한다', async () => {
    const restart = async (o: RigOptions) => {
      const s = await (await rig(o)).service.status();
      return s.enabled && s.restart;
    };
    expect(await restart({ changed: false, supervised: true })).toBe('none');
    expect(await restart({ changed: true, supervised: true })).toBe('button');
    expect(await restart({ changed: true, supervised: false })).toBe('manual');
  });
});

describe('세션의 권한', () => {
  const options = {
    allowedTools: maintainTools(8999),
    disallowedTools: mergeDisallowed(MAINTAIN_DENIED),
    permissionMode: 'acceptEdits' as const,
  };

  test('파일 도구는 작업 폴더 규칙으로만, 셸은 정한 명령만 연다', () => {
    expect(options.allowedTools).toContain('Edit(./**)');
    expect(options.allowedTools).not.toContain('Bash');
    expect(options.allowedTools.filter((t) => ['Read', 'Edit', 'Write', 'Grep', 'Glob'].includes(t))).toEqual([]);
    // `--no-env-file` 이 없는 bun 은 .env 의 토큰을 세션에 들인다
    expect(options.allowedTools.filter((t) => t.startsWith('Bash(bun') && !t.includes('--no-env-file'))).toEqual([]);
  });

  test('푸시와 웹 도구를 막는다', () => {
    expect(options.disallowedTools).toContain('Bash(git push:*)');
    expect(deniedReason('WebFetch', options)).not.toBeNull();
  });

  test('프롬프트에 저장소 규칙과 주소를 싣는다', () => {
    const text = maintainPrompt({ appName: 'X Agent', repo: repoDir(), port: 8999, windows: false });
    expect(text).toContain('시험을 먼저 쓴다.');
    expect(text).toContain('web.md');
    expect(text).toContain('http://127.0.0.1:8999');
  });
});

test('라우트: 접수 202, 잘못된 입력 400, 없는 대화 404, 처리 중 409', async () => {
  const { service } = await rig({ respond: held().respond });
  const app = new Hono();
  app.onError((e, c) => errorResponse(e, c.req.method, c.req.path));
  maintainRoutes(app, service);
  const post = (body: unknown) => app.request('/api/maintain', { method: 'POST', body: JSON.stringify(body) });
  expect((await post({})).status).toBe(400);
  expect((await post({ question: '하나', model: 'gpt' })).status).toBe(400);
  expect((await post({ question: '하나', threadId: 9 })).status).toBe(404);
  const accepted = await post({ question: '하나' });
  expect(accepted.status).toBe(202);
  const { id } = (await accepted.json()) as { id: number };
  expect((await post({ question: '둘' })).status).toBe(409);
  expect((await app.request(`/api/maintain/threads/${id}`)).status).toBe(200);
  expect(await (await app.request(`/api/maintain/${id}/abort`, { method: 'POST' })).json()).toMatchObject({ ok: true });
  await service.idle();
  expect(await (await app.request('/api/maintain/status')).json()).toMatchObject({ enabled: true, dirty: 1, busy: false });
});
