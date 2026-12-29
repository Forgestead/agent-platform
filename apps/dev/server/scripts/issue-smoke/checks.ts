/** `--checks`: 「자동 검사」가 전부터 있던 실패는 넘기고 새 실패만 돌려보내는가, 에이전트가 그것을 고치는가. 작업 공간의 「검사」도 본다. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { api, BASE, check, home } from './app.ts';
import { MARK, OLD_TEST } from './checks-seed.ts';
import { REPO, STEP_TIMEOUT_MS } from './options.ts';
import { git, origin, root } from './remote.ts';
import { events, type SessionJson, waitFor } from './sessions.ts';

const PAGE = { Origin: BASE };

/** 자동 검사를 켜고 첫 이슈를 리뷰 확인까지 돌린다. `foundName` 은 찾은 명령 네 개를 확인하는 이름이다. */
export async function reviewWithChecks(foundName: string): Promise<SessionJson> {
  console.log('1) 자동 검사 설정 → 분석');
  const form = { path: REPO, checkGate: 'true' };
  const outside = await api('POST', '/api/project-settings', form);
  check('화면 밖(Origin 없음) 자동 검사 설정은 받지 않는다', outside.ok === false, outside.result);
  const saved = await api('POST', '/api/project-settings', form, PAGE);
  check('자동 검사를 켠다', saved.ok === true, saved.result);
  const found = await api('GET', `/api/project-checks?path=${encodeURIComponent(REPO)}`);
  const commands = (found.checks as { command: string }[]).map((c) => c.command);
  check(foundName, commands.length === 4, commands.join(' | '));
  await api('POST', `/api/issues-command?cmd=${encodeURIComponent('스캔')}`);
  let s = await waitFor(['DESIGN_WAIT', 'REVIEW_WAIT']);
  if (s.state === 'DESIGN_WAIT') {
    console.log('2) 진행 → 수정 → 검사 → 다시 수정 → 리뷰 확인');
    await api('POST', '/api/issues-reply', { text: '진행', sessionId: '1' });
    s = await waitFor(['REVIEW_WAIT']);
  }
  check('리뷰 확인 대기', s.state === 'REVIEW_WAIT', s.lastError ?? '');
  return s;
}

/** 검사 기록: 첫 검사가 새 실패만 돌려보내고, 다시 고친 뒤 통과했는가. */
export async function checkRounds(s: SessionJson): Promise<void> {
  const lines = (await events(1)).filter((e) => /^(\[(OK|SKIP|FAIL)\]|검증 \d회차 시작)/.test(e.message ?? ''));
  console.log(`--- 검사 기록\n${lines.map((e) => e.message).join('\n')}\n---`);
  const rounds: { message: string; detail: string }[][] = [];
  for (const e of lines) {
    if (e.message!.startsWith('검증')) {
      rounds.push([]);
    } else {
      rounds.at(-1)?.push({ message: e.message!, detail: (await api('GET', `/api/agent/events/${e.id}`)).detail ?? '' });
    }
  }
  const at = (round: number, name: string) => rounds.at(round)?.find((e) => e.message.includes(name));
  const lint = at(0, '린트');
  console.log(`--- 첫 린트\n${lint?.detail ?? '(없음)'}\n---`);
  check('첫 검사가 새 린트 실패를 잡았다', lint?.message.startsWith('[FAIL]') === true && lint.detail.includes('farewell()'));
  check('전부터 있던 린트 실패는 돌려보내지 않는다', lint !== undefined && !lint.detail.includes('greet()'));
  check('전부터 있던 시험 실패는 막지 않는다', at(0, '테스트')?.message.startsWith('[SKIP]') === true);
  check('다시 고친 뒤에는 새 실패가 없다', rounds.length === 2 && rounds[1]!.every((e) => !e.message.startsWith('[FAIL]')));
  // 리뷰어가 전부터 있던 실패를 문제 삼으면 맞는 수정도 여기서 막힌다
  check('최종 검증을 통과했다', (s.verifyResult ?? '').startsWith('✅'));
  console.log(`--- 검증\n${s.verifyResult ?? ''}\n---`);
}

export async function checksRun(): Promise<void> {
  const s = await reviewWithChecks('설치, 린트, 빌드, 테스트를 찾았다');
  if (s.state !== 'REVIEW_WAIT') {
    return;
  }
  await checkRounds(s);

  const tree = join(home, 'work', 'acme__demo__wt', 'issue-1');
  const file = join(tree, 'greet.js');
  const source = readFileSync(file, 'utf8');
  console.log(`--- greet.js\n${source}\n---`);
  const { farewell } = createRequire(import.meta.url)(file) as { farewell: (name: string) => string };
  check('요청한 함수가 동작한다', farewell('A') === 'Bye, A!', farewell('A'));
  check('새 함수에 규칙의 주석이 있다', new RegExp(`${MARK}\\r?\\n(async )?function farewell`).test(source));
  check('옛 시험을 고치지 않았다', git(tree, 'status', '--porcelain', '--', OLD_TEST, 'package.json').trim() === '');
  check('이슈 작업트리에 의존성을 받지 않았다', !existsSync(join(tree, 'node_modules')));

  await workspaceChecks();
}

/** 작업 공간: 검사 → 실패를 대화에 넣어 고치게 → 다시 검사. */
async function workspaceChecks(): Promise<void> {
  console.log('3) 작업 공간의 「검사」');
  const dir = join(root, 'folder');
  mkdirSync(dir);
  git(root, 'clone', '-q', origin, dir);
  writeFileSync(join(dir, 'package.json'), '{"name":"demo","private":true,"scripts":{"test":"node --test"}}\n');
  const ws = await api('POST', '/api/workspaces', { path: dir });
  check('작업 공간 등록', ws.ok === true, ws.result);
  const outside = await api('POST', `/api/workspaces/${ws.id}/checks`, { id: 'x' });
  check('화면 밖(Origin 없음) 검사는 받지 않는다', outside.ok === false, outside.result);
  const first = await runChecks(ws.id);
  check('실패를 보여 준다', first.results[0]?.status === 'fail', first.results.map((r) => `${r.status} ${r.name}`).join(', '));
  const asked = await api('POST', `/api/workspaces/${ws.id}/ask`, {
    question: `${first.report ?? ''}\n\n시험은 맞으니 greet.js 를 고쳐 주세요.`,
  });
  const until = Date.now() + STEP_TIMEOUT_MS;
  for (;;) {
    const t = await api('GET', `/api/workspaces/threads/${asked.threadId}?afterId=0`);
    const turn = (t.turns as { id: number; state: string; lastError: string | null }[]).find((x) => x.id === asked.id)!;
    if (['DONE', 'FAILED', 'ABORTED'].includes(turn.state)) {
      check('결과를 받아 고쳤다', turn.state === 'DONE', turn.lastError ?? '');
      break;
    }
    if (Date.now() > until) {
      throw new Error('작업 공간의 요청이 끝나기를 기다리다 시간 초과');
    }
    await Bun.sleep(1000);
  }
  const second = await runChecks(ws.id);
  check('고친 뒤에는 통과한다', second.results[0]?.status === 'ok', second.results[0]?.output.slice(-300));
}

interface RunJson {
  running: boolean;
  results: { name: string; status: string; output: string }[];
  report: string | null;
}

async function runChecks(id: number): Promise<RunJson> {
  const view = await api('GET', `/api/workspaces/${id}/checks`);
  const started = await api('POST', `/api/workspaces/${id}/checks`, { id: view.checks[0].id }, PAGE);
  check('검사를 시작한다', started.ok === true, started.result);
  const until = Date.now() + 60_000;
  for (;;) {
    const { run } = (await api('GET', `/api/workspaces/${id}/checks`)) as { run: RunJson };
    if (!run.running) {
      return run;
    }
    if (Date.now() > until) {
      throw new Error('작업 공간의 검사가 끝나기를 기다리다 시간 초과');
    }
    await Bun.sleep(500);
  }
}
