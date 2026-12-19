import { AgentError } from '@forgestead/agent-core/claude/types.ts';
import { afterEach, beforeEach, expect, test } from 'bun:test';

import { CHAT_RUN_WINDOWS_REASON } from '../src/api/research.ts';
import type { ActiveJobsView, ChatTurn, ErrorBody, JobEventView, JobView } from '../src/api/views.ts';
import { type HttpRig, httpRig } from './support/http.ts';

let rig: HttpRig;
beforeEach(() => {
  rig = httpRig();
});
afterEach(() => rig.close());

test('대화: 보내기, 목록(오래된 것부터), 답, 이번에 남긴 기록, 새 대화면 세션이 바뀐다', async () => {
  const p = await rig.project();
  let n = 0;
  rig.respond(async (req, tools) => {
    n++;
    if (n === 1) {
      await tools.call('mcp__research__record_finding', { text: '발견', sourceKind: 'CHAT' });
      await tools.call('mcp__research__add_todo', { text: '할 일' });
      // 실행기가 내는 꼴의 편집 이벤트: 성공한 것만 「고친 파일」에 들고, 거부(⚠ 결과)는 빠진다
      const edit = (id: string, path: string) =>
        req.onActivity?.(
          'TOOL',
          `Edit ${path}`,
          JSON.stringify({ toolUseId: id, name: 'Edit', input: { file_path: `${req.cwd}/${path}` } }),
          { toolUseId: id },
        );
      edit('e1', 'notes/idea.md');
      edit('e2', 'references/paper.pdf');
      req.onActivity?.('TOOL_RESULT', '⚠ 거부', null, { toolUseId: 'e2' });
      // 명령: 성공(0), 실패(Exit code 3), 권한 거부(코드 없음), 시간 초과(코드 없음, 거부 아님)
      const bash = (id: string, command: string) =>
        req.onActivity?.('TOOL', `Bash ${command}`, JSON.stringify({ toolUseId: id, name: 'Bash', input: { command } }), { toolUseId: id });
      bash('b1', 'python3 -c "print(42)"');
      req.onActivity?.('TOOL_RESULT', '↳ 42', '42\n', { toolUseId: 'b1' });
      bash('b2', 'pytest -q');
      req.onActivity?.('TOOL_RESULT', '⚠ Bash 오류: Exit code 3', 'Exit code 3\nerror', { toolUseId: 'b2' });
      bash('b3', 'mv references x');
      req.onActivity?.('TOOL_RESULT', '⚠ Bash 오류: Permission to use Bash with command mv references x has been denied.', null, {
        toolUseId: 'b3',
      });
      bash('b4', 'python3 train.py');
      req.onActivity?.('TOOL_RESULT', '⚠ Bash 오류: Command timed out after 2m 0s', 'Command timed out after 2m 0s', { toolUseId: 'b4' });
    }
    return { text: `답 ${n}`, sessionId: req.resumeSessionId ?? `S${n}` };
  });
  expect((await rig.call('POST', `/api/projects/${p.id}/chat`, { message: '' })).status).toBe(400);
  const first = await rig.json<ChatTurn>('POST', `/api/projects/${p.id}/chat`, { message: '첫 질문' }, 202);
  expect(first).toMatchObject({ message: '첫 질문', answer: null, records: {}, files: [], commands: [] });
  await rig.idle();
  await rig.json('POST', `/api/projects/${p.id}/chat`, { message: '둘째' }, 202);
  await rig.idle();
  await rig.json('POST', `/api/projects/${p.id}/chat/reset`, undefined, 200);
  await rig.json('POST', `/api/projects/${p.id}/chat`, { message: '새 대화' }, 202);
  await rig.idle();
  const turns = await rig.json<ChatTurn[]>('GET', `/api/projects/${p.id}/chat`);
  expect(turns.map((t) => [t.message, t.status, t.answer, t.sessionId])).toEqual([
    ['첫 질문', 'DONE', '답 1', 'S1'],
    ['둘째', 'DONE', '답 2', 'S1'],
    ['새 대화', 'DONE', '답 3', 'S3'],
  ]);
  expect(turns[0]?.records).toEqual({ record_finding: 1, add_todo: 1 });
  expect(turns[0]?.files).toEqual(['notes/idea.md']);
  expect(turns[0]?.commands).toEqual([
    { command: 'python3 -c "print(42)"', ok: true, exitCode: 0, denied: false },
    { command: 'pytest -q', ok: false, exitCode: 3, denied: false },
    { command: 'mv references x', ok: false, exitCode: null, denied: true },
    { command: 'python3 train.py', ok: false, exitCode: null, denied: false },
  ]);
  expect(turns[1]?.records).toEqual({});
  expect(turns[1]?.files).toEqual([]);
  expect(turns[1]?.commands).toEqual([]);
});

test('긴 「실행」 차례: 이벤트가 2000개를 넘어도 뒤쪽 명령과 고친 파일이 빠지지 않는다(나눠 읽는다)', async () => {
  const p = await rig.project();
  rig.respond((req) => {
    for (let i = 0; i < 2100; i++) {
      req.onActivity?.('TEXT', `진행 ${i}`, null);
    }
    req.onActivity?.('TOOL', 'Bash pytest -q', JSON.stringify({ toolUseId: 'late', name: 'Bash', input: { command: 'pytest -q' } }), {
      toolUseId: 'late',
    });
    req.onActivity?.('TOOL_RESULT', '↳ ok', 'ok\n', { toolUseId: 'late' });
    req.onActivity?.(
      'TOOL',
      'Write late.md',
      JSON.stringify({ toolUseId: 'w', name: 'Write', input: { file_path: 'late.md', content: '' } }),
      { toolUseId: 'w' },
    );
    return { text: '끝', sessionId: 'S1' };
  });
  await rig.json('POST', `/api/projects/${p.id}/chat`, { message: '오래 돌려 줘' }, 202);
  await rig.idle();
  const [turn] = await rig.json<ChatTurn[]>('GET', `/api/projects/${p.id}/chat`);
  expect(turn?.commands).toEqual([{ command: 'pytest -q', ok: true, exitCode: 0, denied: false }]);
  expect(turn?.files).toEqual(['late.md']);
});

test('대화 모드: 기본은 「실행」(CHAT_RUN), WEB 은 「웹」(CHAT), 두 모드가 한 목록과 한 세션, 모르는 모드는 400', async () => {
  const p = await rig.project();
  rig.respond((req) => ({ text: req.prompt, sessionId: req.resumeSessionId ?? 'S1' }));
  const run = await rig.json<ChatTurn>('POST', `/api/projects/${p.id}/chat`, { message: '테스트 돌려 줘' }, 202);
  expect(run.mode).toBe('RUN');
  await rig.idle();
  const web = await rig.json<ChatTurn>('POST', `/api/projects/${p.id}/chat`, { message: '관련 논문 찾아 줘', mode: 'WEB' }, 202);
  expect(web.mode).toBe('WEB');
  await rig.idle();
  const res = await rig.call('POST', `/api/projects/${p.id}/chat`, { message: 'x', mode: 'SHELL' });
  expect(res.status).toBe(400);
  expect(((await res.json()) as ErrorBody).result).toContain('대화 모드는 RUN, WEB 중 하나');
  const turns = await rig.json<ChatTurn[]>('GET', `/api/projects/${p.id}/chat`);
  expect(turns.map((t) => [t.mode, t.message, t.sessionId])).toEqual([
    ['RUN', '테스트 돌려 줘', 'S1'],
    ['WEB', '관련 논문 찾아 줘', 'S1'],
  ]);
  const jobs = await rig.json<JobView[]>('GET', `/api/projects/${p.id}/jobs`);
  expect(jobs.map((j) => j.kind).sort()).toEqual(['CHAT', 'CHAT_RUN']);
});

test('Windows 면 대화의 「실행」은 이유와 함께 400, 「웹」은 받는다', async () => {
  await rig.close();
  rig = httpRig({ windows: true });
  const p = await rig.project();
  rig.respond(() => ({ text: '답' }));
  const res = await rig.call('POST', `/api/projects/${p.id}/chat`, { message: '돌려 줘', mode: 'RUN' });
  expect(res.status).toBe(400);
  expect(((await res.json()) as ErrorBody).result).toBe(CHAT_RUN_WINDOWS_REASON);
  expect((await rig.json<ChatTurn>('POST', `/api/projects/${p.id}/chat`, { message: '찾아 줘', mode: 'WEB' }, 202)).mode).toBe('WEB');
});

test('작업 줄: 도는 것과 줄 선 것, 활동(상세 포함), 중단, 실패 이유', async () => {
  const p = await rig.project();
  let release: () => void = () => {};
  rig.respond(
    (req) =>
      new Promise((resolve) => {
        req.onActivity?.('TEXT', '폴더를 읽습니다', '긴 상세');
        release = () => resolve({});
      }),
    () => {
      throw new AgentError('Claude Code 가 끝나지 않았습니다');
    },
  );
  const a = await rig.json<JobView>('POST', `/api/projects/${p.id}/jobs/status`, undefined, 202);
  const b = await rig.json<JobView>('POST', `/api/projects/${p.id}/jobs/overview`, undefined, 202);
  const c = await rig.json<JobView>('POST', `/api/projects/${p.id}/jobs/status`, undefined, 202);
  await Bun.sleep(5);
  const active = await rig.json<ActiveJobsView>('GET', '/api/jobs/active');
  expect(active.queue).toMatchObject({ running: a.id, queued: 2 });
  expect(active.jobs.map((j) => [j.id, j.status])).toEqual([
    [a.id, 'RUNNING'],
    [b.id, 'QUEUED'],
    [c.id, 'QUEUED'],
  ]);
  expect(active.jobs[0]).toMatchObject({ kind: 'STATUS', title: '현황 정리: 현황 정리', projectId: p.id });
  const events = await rig.json<JobEventView[]>('GET', `/api/jobs/${a.id}/events`);
  const info = events.find((e) => e.message === '폴더를 읽습니다');
  expect(info?.detail).toBe('긴 상세');
  expect(await rig.json<JobEventView[]>('GET', `/api/jobs/${a.id}/events?after=${events.at(-1)!.id}`)).toEqual([]);

  expect(await rig.json<{ aborted: boolean }>('POST', `/api/jobs/${c.id}/abort`, undefined, 200)).toEqual({ aborted: true });
  release();
  await rig.idle();
  const list = await rig.json<JobView[]>('GET', `/api/projects/${p.id}/jobs`);
  expect(list.map((j) => [j.id, j.status])).toEqual([
    [c.id, 'ABORTED'],
    [b.id, 'FAILED'],
    [a.id, 'DONE'],
  ]);
  expect(list[1]?.error).toContain('끝나지 않았습니다');
  expect(list[2]?.answer).toBe('끝났습니다.');
  expect((await rig.json<JobView[]>('GET', `/api/projects/${p.id}/jobs?kind=OVERVIEW`)).map((j) => j.id)).toEqual([b.id]);
  expect((await rig.call('GET', `/api/projects/${p.id}/jobs?kind=NOPE`)).status).toBe(400);
  expect((await rig.call('GET', '/api/jobs/9999')).status).toBe(404);
  expect((await rig.call('POST', '/api/jobs/9999/abort')).status).toBe(404);
});
