import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { readEnvFile } from '@forgestead/agent-core/config/env.ts';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import type { ExtraMcp } from '../src/agent/coding-agent.ts';
import { createServices, type Services } from '../src/boot/services.ts';
import { loadConfig } from '../src/config/config.ts';
import { type AppDatabase, openMemoryDatabase } from '../src/db/open.ts';
import { createHandler } from '../src/http/app.ts';
import { CONTEXT7_PAGE_ONLY } from '../src/http/mcp-routes.ts';
import { CALLS_PER_ISSUE, DocLookup } from '../src/issue/doc-lookup.ts';
import { outgoingProblem } from '../src/mcp/outgoing-check.ts';
import { closeEngines, engine, ok, request, SESSION, text, toolResult, toolUse } from './support/engine-harness.ts';

const REPO = 'acme/Villa_Insight-WEB';
const QUERY = 'mcp__context7__query-docs';
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'doc-lookup-'));
});
afterEach(() => {
  closeEngines();
  rmSync(home, { recursive: true, force: true });
});

describe('나가는 검색어 검사', () => {
  test('라이브러리에 관한 일반적인 질문은 보낸다', () => {
    for (const q of [
      'How to configure RestClient timeouts in Spring Boot 3.5?',
      'Difference between #{} and ${} in MyBatis dynamic SQL foreach',
      'Vue 2.7 Vue.set reactivity caveats for arrays with v-for and :key',
      'return application/json with @RestController',
      'configure application.yml spring.datasource.hikari.maximum-pool-size',
      '@vue/composition-api usage in Vue.js 2',
      'org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean usage',
      'Spring Boot 에서 RestClient 시간 제한 설정하는 방법',
    ]) {
      expect(outgoingProblem(q, REPO), q).toBeNull();
    }
  });

  test('저장소의 내용이 섞인 것은 보내지 않는다', () => {
    for (const [q, why] of [
      ['How does acme/villa_insight-web parse price?', '저장소 이름'],
      ['villa insight web price parsing', '저장소 이름'],
      ['error in src/main/java/com/acme/Price.java', '파일 경로나 주소'],
      ['error in service/Price.java', '파일 경로나 주소'],
      ['open ~/work/app', '파일 경로나 주소'],
      ['open C:\\work\\app', '파일 경로나 주소'],
      ['call http://intra.acme.local/x', '파일 경로나 주소'],
      ['connect to 10.0.0.12 with JDBC', '이메일이나 IP 주소'],
      ['login as dev@acme.com', '이메일이나 IP 주소'],
      [`use token ghp_${'a1B2'.repeat(9)}`, '토큰이나 키로 보이는 글'],
      ['int a = 1; int b = 2;', '여러 줄이거나 코드로 보이는 글'],
      ['fix this\nclass A {}', '여러 줄이거나 코드로 보이는 글'],
      ['a '.repeat(200), '300자보다 긴 글'],
    ] as const) {
      expect(outgoingProblem(q, REPO), q).toBe(why);
    }
    // 짧은 저장소 이름은 보통 낱말이라 `owner/repo` 로만 본다
    expect(outgoingProblem('Spring REST api versioning', 'acme/api')).toBeNull();
    expect(outgoingProblem('acme/api versioning', 'acme/api')).toBe('저장소 이름');
  });
});

describe('공식 문서 조회', () => {
  function lookup(over: { enabled?: boolean; allowed?: boolean } = {}) {
    const events: string[] = [];
    let counted = 0;
    const d = new DocLookup({
      context7: {
        enabled: over.enabled ?? true,
        server: () => ({ config: { type: 'http', url: 'https://mcp.example/mcp' }, env: { CONTEXT7_API_KEY: 'k' } }),
        countCall: () => void counted++,
      },
      allowed: () => over.allowed ?? true,
      events: {
        emit: (id, kind, message, detail) => (events.push(`${id} ${kind} ${message}${detail ? ` | ${detail}` : ''}`), null as never),
      },
    });
    return { d, events, counted: () => counted };
  }
  const issue = (n: number) => ({ id: n, projectPath: REPO, issueNumber: n });
  const ask = (x: ExtraMcp, query: string, libraryId = '/spring-projects/spring-boot') => x.check(QUERY, { libraryId, query });

  test('꺼져 있거나 프로젝트에서 껐으면 싣지 않는다', async () => {
    expect(await lookup({ enabled: false }).d.forRun(issue(1), home)).toBeNull();
    expect(await lookup({ allowed: false }).d.forRun(issue(1), home)).toBeNull();
  });

  test('저장소의 버전과 정해 둔 문서 ID를 알려 준다', async () => {
    writeFileSync(join(home, 'package.json'), '{"dependencies":{"vue":"^2.7.16","axios":"1.7.0"}}');
    const x = (await lookup().d.forRun(issue(1), home))!;
    expect(x.note).toContain('- Vue 2.7.16 · 문서 ID `/vuejs/v2.vuejs.org`\n- axios 1.7.0\n');
    expect(x.tools).toEqual(['mcp__context7__resolve-library-id', QUERY]);
  });

  test('보낸 것과 막은 것을 기록하고, 막은 것은 세지 않는다', async () => {
    const { d, events, counted } = lookup();
    const x = (await d.forRun(issue(1), home))!;
    expect(ask(x, 'RestClient timeout')).toBeNull();
    expect(ask(x, `key ghp_${'a1B2'.repeat(9)}`)).toStartWith('Context7로 보내지 않았습니다(토큰이나 키로 보이는 글)');
    expect(ask(x, 'x', '../../etc')).toContain('라이브러리 ID 형식이 아님');
    expect(ask(x, 'x', '/acme/villa-insight-web')).toContain('저장소 이름');
    expect(x.check(QUERY, { libraryId: '/a/b', query: { nested: 'x' } })).toContain('검사할 수 없는 입력');
    expect(x.check('mcp__context7__upload', {})).toContain('허용하지 않은 도구');
    expect(counted()).toBe(1);
    expect(events[0]).toBe(`1 INFO 공식 문서 조회 1/${CALLS_PER_ISSUE}: /spring-projects/spring-boot · RestClient timeout`);
    expect(events[1]).toBe(
      '1 INFO 공식 문서 조회를 보내지 않았습니다: 토큰이나 키로 보이는 글 | /spring-projects/spring-boot · key [가림]',
    );
  });

  test('이슈마다 상한이 있고 실행이 바뀌어도 이어 센다', async () => {
    const { d, counted } = lookup();
    const first = (await d.forRun(issue(1), home))!;
    for (let i = 0; i < CALLS_PER_ISSUE; i++) {
      expect(ask(first, `question ${i}`)).toBeNull();
    }
    expect(ask((await d.forRun(issue(1), home))!, 'more')).toContain(`이슈당 ${CALLS_PER_ISSUE}회를 모두 씀`);
    expect(ask((await d.forRun(issue(2), home))!, 'more')).toBeNull();
    expect(counted()).toBe(CALLS_PER_ISSUE + 1);
    d.forget(issue(1));
    expect(ask(first, 'again')).toBeNull();
  });

  test('실패는 같은 실행에서 한 번만 알리고, 스스로 막은 것은 실패로 알리지 않는다', async () => {
    const { d, events } = lookup();
    const x = (await d.forRun(issue(1), home))!;
    x.onTrouble('Rate limit exceeded');
    x.onTrouble('Rate limit exceeded');
    x.onTrouble(ask(x, 'a\nb')!);
    expect(events.filter((e) => e.includes('ERROR'))).toEqual([
      '1 ERROR 공식 문서를 조회하지 못했습니다(문서 없이 진행) | Rate limit exceeded',
    ]);
  });
});

describe('엔진', () => {
  function extra() {
    const troubles: string[] = [];
    const checked: unknown[] = [];
    const x: ExtraMcp = {
      servers: { context7: { type: 'http', url: 'u' } },
      tools: [QUERY],
      env: { CONTEXT7_API_KEY: 'k' },
      note: '공식 문서 안내',
      check: (tool, input) => (checked.push([tool, input]), '안 됨'),
      onTrouble: (t) => void troubles.push(t),
    };
    return { x, troubles, checked };
  }

  test('설계와 수정에는 등록한 서버와 함께 싣고, 검증과 확인 없는 실행에는 싣지 않는다', async () => {
    const { x } = extra();
    const e = engine(ok(text('끝')), {
      mcpFor: () => ({ servers: { db: { type: 'http', url: 'd' } }, tools: ['mcp__db'], env: { DB_KEY: 'v' }, usageHint: 'DB 안내' }),
    });
    await e.agent.run(request({ stage: 'FIX', extraMcp: x }));
    await e.agent.run(request({ stage: 'VERIFY', extraMcp: x }));
    await e.agent.run(
      request({ extraMcp: x, overrides: { source: 'workspace', access: { permission: { mode: 'bypass' }, mcpServers: [] } } }),
    );
    const [fix, verify, bypass] = e.calls.map((c) => c.options);
    expect(Object.keys(fix!.mcpServers!)).toEqual(['db', 'context7']);
    expect(fix!.allowedTools).toEqual(expect.arrayContaining(['mcp__db', QUERY]));
    expect(fix!.env).toMatchObject({ CONTEXT7_API_KEY: 'k', DB_KEY: 'v' });
    expect(JSON.stringify(fix!.systemPrompt)).toContain('공식 문서 안내');
    expect(verify!.mcpServers).toBeUndefined();
    expect(verify!.env!.CONTEXT7_API_KEY).toBeUndefined();
    expect(Object.keys(bypass!.mcpServers!)).toEqual(['db']);
  });

  test('도구를 부르기 전에 검사하고, 연결 실패와 오류 답을 알린다', async () => {
    const { x, troubles, checked } = extra();
    const e = engine(
      ok(
        {
          type: 'system',
          subtype: 'init',
          session_id: SESSION,
          mcp_servers: [
            { name: 'context7', status: 'failed' },
            { name: 'db', status: 'failed' },
          ],
        },
        toolUse('t1', QUERY, { query: 'a' }),
        toolResult('t1', [{ type: 'text', text: 'boom' }], true),
        toolUse('t2', QUERY, { query: 'b' }),
        toolResult('t2', [{ type: 'text', text: 'Monthly quota exceeded' }]),
        toolUse('t3', QUERY, { query: 'c' }),
        toolResult('t3', [{ type: 'text', text: `Rate limit docs ${'x'.repeat(700)}` }]),
        toolUse('t4', 'Read', { file_path: 'a' }),
        toolResult('t4', 'no', true),
      ),
    );
    await e.agent.run(request({ extraMcp: x }));
    expect(troubles.map((t) => t.trim())).toEqual(['context7 서버에 연결하지 못했습니다', 'boom', 'Monthly quota exceeded']);
    const hook = e.calls[0]!.options.hooks!.PreToolUse![0]!.hooks[0]!;
    const run = (tool: string) =>
      hook({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { query: 'q' }, session_id: SESSION } as never, undefined, {
        signal: new AbortController().signal,
      });
    expect(await run(QUERY)).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: '안 됨' } });
    expect(await run('mcp__db__query')).toEqual({});
    expect(checked).toEqual([[QUERY, { query: 'q' }]]);
  });
});

describe('설정 API', () => {
  let services: Services;
  let database: AppDatabase;
  let call: (method: string, path: string, form?: Record<string, string>, origin?: boolean) => Promise<any>;
  afterEach(() => {
    services.stop();
    database.close();
  });

  function open(env = '# 내 설정\n', osEnv: Record<string, string> = {}) {
    const file = join(home, '.env');
    writeFileSync(file, env);
    const config = loadConfig({ FORGESTEAD_PEERS: 'off', ...osEnv }, readEnvFile(file), home);
    database = openMemoryDatabase();
    services = createServices(config, database, { osEnv });
    const handler = createHandler(config, { status: services.status, routes: services.routes });
    const base = `http://127.0.0.1:${config.port}`;
    call = async (method, path, form, origin = true) =>
      (
        await handler(
          new Request(`${base}/api/mcp-servers${path}`, {
            method,
            headers: origin ? { Origin: base } : {},
            ...(form === undefined ? {} : { body: new URLSearchParams(form) }),
          }),
        )
      ).json();
  }

  test('기본은 꺼짐이고, 켜고 키를 넣으면 .env에 남고 키는 돌려주지 않는다', async () => {
    open();
    expect(await call('GET', '/context7')).toEqual({
      enabled: false,
      enabledFixed: false,
      hasKey: false,
      keyFixed: false,
      mcpEnabled: true,
      registered: false,
      calls: 0,
    });
    expect(await call('POST', '/context7/enabled', { on: 'true' }, false)).toEqual({ ok: false, result: CONTEXT7_PAGE_ONLY });
    expect((await call('POST', '/context7/enabled', { on: 'true' })).ok).toBe(true);
    expect((await call('POST', '/context7/key', { key: '키 아님' })).ok).toBe(false);
    expect((await call('POST', '/context7/key', { key: ' ctx7sk-TESTONLY-0123 ' })).ok).toBe(true);
    await call('POST', '', { name: 'context7', type: 'http', url: 'https://x' });
    const view = await call('GET', '/context7');
    expect(view).toMatchObject({ enabled: true, hasKey: true, registered: true });
    expect(JSON.stringify(view)).not.toContain('TESTONLY');
    expect(readFileSync(join(home, '.env'), 'utf8')).toBe('# 내 설정\nCONTEXT7_ENABLED=true\nCONTEXT7_API_KEY=ctx7sk-TESTONLY-0123\n');
    expect((await call('POST', '/context7/key/delete')).ok).toBe(true);
    expect(await call('GET', '/context7')).toMatchObject({ enabled: true, hasKey: false });
  });

  test('환경 변수로 준 값은 바꾸지 못한다', async () => {
    open('', { CONTEXT7_ENABLED: 'true', CONTEXT7_API_KEY: 'ctx7sk-FROMENV', MCP_ENABLED: 'false' });
    expect(await call('GET', '/context7')).toMatchObject({ enabledFixed: true, keyFixed: true, hasKey: true, mcpEnabled: false });
    expect((await call('POST', '/context7/enabled', { on: 'false' })).ok).toBe(false);
    expect((await call('POST', '/context7/key/delete')).ok).toBe(false);
  });
});
