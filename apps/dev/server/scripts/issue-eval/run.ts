/**
 * 품질 시험의 한 번(`issue-eval.ts` 가 프로세스 하나로 띄운다): 이슈 하나를 리뷰 확인까지 돌리고 채점해 `--out` 에 적는다.
 * 앱, 가짜 GitHub, 원격 저장소는 `issue:smoke` 의 것이다.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { VERIFY_FAILED } from '../../src/issue/verify-report.ts';
import { api, BASE, database, home, listener, stopServices } from '../issue-smoke/app.ts';
import { github } from '../issue-smoke/fake-github.ts';
import { EVAL, option, REPO } from '../issue-smoke/options.ts';
import { git } from '../issue-smoke/remote.ts';
import { events, session, type SessionJson } from '../issue-smoke/sessions.ts';
import { grade } from './grade.ts';
import { type EvalRun, sumTokens } from './results.ts';

const RUN_TIMEOUT_MS = 40 * 60_000;
const MAX_REPLIES = 3;

const issue = EVAL!;
const out = option('--out')!;
const startedAt = Date.now();

type Ending = { readonly session: SessionJson | null; readonly why: string | null; readonly limited: boolean };

const ending = await drive().catch((e: unknown): Ending => ({ session: null, why: (e as Error).message, limited: false }));
const seconds = Math.round((Date.now() - startedAt) / 1000);
const log = await events(1).catch(() => []);
const record: EvalRun = {
  issue: issue.id,
  round: Number(option('--round')),
  ...(await judge(ending)),
  verified: ending.session?.verifyResult == null ? null : ending.session.verifyResult.startsWith('✅'),
  refixes: Math.max(0, (ending.session?.verifyRounds ?? 0) - 1),
  seconds,
  ...sumTokens(log.map((e) => e.message)),
};
console.log(`--- 설계안\n${ending.session?.designText ?? ''}\n---`);
console.log(`--- 활동\n${log.map((e) => e.message ?? '').join('\n')}\n---`);
for (const e of log.filter((x) => x.message?.startsWith('✅ 검증') === true || x.message?.startsWith(VERIFY_FAILED) === true)) {
  console.log(`--- ${e.message}\n${(await api('GET', `/api/agent/events/${e.id}`)).detail ?? ''}\n---`);
}
writeFileSync(`${out}.json`, `${JSON.stringify(record, null, 2)}\n`);

await stopServices();
await listener.server.stop(true);
await github.server.stop(true);
database.close();
process.exit(0);

/** 설계 확인에는 「진행」으로 답하며 리뷰 확인까지 간다. */
async function drive(): Promise<Ending> {
  const settings = {
    ...(option('--gate') === 'on' ? { checkGate: 'true' } : {}),
    ...(option('--conventions') === 'on' ? { conventions: readFileSync(issue.conventions, 'utf8') } : {}),
  };
  if (Object.keys(settings).length > 0) {
    const saved = await api('POST', '/api/project-settings', { path: REPO, ...settings }, { Origin: BASE });
    if (saved.ok !== true) {
      throw new Error(`프로젝트 설정을 저장하지 못했습니다: ${saved.result}`);
    }
  }
  await api('POST', `/api/issues-command?cmd=${encodeURIComponent('스캔')}`);
  let last = '';
  let replies = 0;
  for (;;) {
    const s = await session(1).catch(() => null);
    const { limit } = await api('GET', '/api/agent/overview?limit=1');
    if (limit.active === true) {
      return { session: s, why: `사용량 한도(초기화 ${limit.untilText ?? '모름'})`, limited: true };
    }
    if (s !== null && s.state !== last) {
      last = s.state;
      console.log(`… ${s.state} [${Math.round((Date.now() - startedAt) / 1000)}초]`);
      if (s.state === 'REVIEW_WAIT') {
        return { session: s, why: null, limited: false };
      }
      if (['FAILED', 'ABORTED', 'DONE'].includes(s.state)) {
        return { session: s, why: `${s.state}: ${s.lastError ?? '까닭 없음'}`, limited: false };
      }
      if (s.state === 'DESIGN_WAIT') {
        if (replies++ === MAX_REPLIES) {
          return { session: s, why: '설계 확인을 되풀이했습니다', limited: false };
        }
        await api('POST', '/api/issues-reply', { text: '진행', sessionId: '1' });
      }
    }
    if (Date.now() - startedAt > RUN_TIMEOUT_MS) {
      return { session: s, why: `시간 초과(${last})`, limited: false };
    }
    await Bun.sleep(1000);
  }
}

async function judge(end: Ending): Promise<Pick<EvalRun, 'outcome' | 'why'>> {
  if (end.limited || end.session === null) {
    return { outcome: 'void', why: end.why };
  }
  if (end.why !== null) {
    return { outcome: 'stopped', why: end.why };
  }
  const tree = join(home, 'work', 'acme__demo__wt', 'issue-1');
  try {
    git(tree, 'add', '-A');
    writeFileSync(`${out}.diff`, git(tree, 'diff', '--cached', 'origin/main'));
    const g = await grade(issue, tree);
    console.log(g.passed ? '채점: 통과' : `채점: 실패(${g.failedAt})\n${g.output}`);
    return { outcome: g.passed ? 'pass' : 'fail', why: g.failedAt };
  } catch (e) {
    return { outcome: 'void', why: (e as Error).message };
  }
}
