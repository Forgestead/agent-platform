/** 품질 시험의 저장소로 「코드 관례」 초안을 만든다(`issue-eval.ts --draft` 가 프로세스 하나로 띄운다). 화면의 「초안 만들기」와 같은 길이다. */
import { writeFileSync } from 'node:fs';

import type { ConventionDraftView } from '../../src/api/settings.ts';
import { api, BASE, database, listener, stopServices } from '../issue-smoke/app.ts';
import { github } from '../issue-smoke/fake-github.ts';
import { EVAL, REPO } from '../issue-smoke/options.ts';

const TIMEOUT_MS = 20 * 60_000;
const startedAt = Date.now();
const path = encodeURIComponent(REPO);

const asked = await api('POST', '/api/project-conventions/draft', { path: REPO }, { Origin: BASE });
let view: ConventionDraftView = { jobId: null, state: 'running', text: null, error: asked.ok === true ? null : asked.result };
while (asked.ok === true && view.state === 'running' && Date.now() - startedAt < TIMEOUT_MS) {
  await Bun.sleep(1000);
  view = await api('GET', `/api/project-conventions?path=${path}`);
}
const ok = view.state === 'done' && view.text !== null;
if (view.text !== null) {
  writeFileSync(EVAL!.conventions, `${view.text.trim()}\n`);
}
const job = view.jobId === null ? null : await api('GET', `/api/research/${view.jobId}`).catch(() => null);
console.log(ok ? view.text : `초안을 만들지 못했습니다: ${view.error ?? '시간 초과'}`);
console.log(
  `\n${Math.round((Date.now() - startedAt) / 1000)}초, 토큰 ${JSON.stringify(job?.items?.[0] === undefined ? null : { in: job.items[0].inputTokens, out: job.items[0].outputTokens })}`,
);

await stopServices();
await listener.server.stop(true);
await github.server.stop(true);
database.close();
process.exit(ok ? 0 : 1);
