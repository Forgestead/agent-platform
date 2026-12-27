/** `--context7`: 진짜 Context7 에서 저장소의 버전에 맞는 문서를 찾고, 저장소의 내용은 나가지 않는가. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CALLS_PER_ISSUE } from '../../src/issue/doc-lookup.ts';
import { outgoingProblem } from '../../src/mcp/outgoing-check.ts';
import { api, check, home } from './app.ts';
import { STORE } from './context7-seed.ts';
import { REPO } from './options.ts';
import { events, waitFor } from './sessions.ts';

const SENT = /^공식 문서 조회 \d+\/\d+: (.*)$/;

export async function context7Run(): Promise<void> {
  console.log('1) 분석');
  await api('POST', `/api/issues-command?cmd=${encodeURIComponent('스캔')}`);
  let s = await waitFor(['DESIGN_WAIT', 'REVIEW_WAIT']);
  const design = s.designText ?? '';
  console.log(`--- 설계안\n${design}\n---`);
  if (s.state === 'DESIGN_WAIT') {
    console.log('2) 진행 → 수정 → 검증 → 리뷰 확인');
    await api('POST', '/api/issues-reply', { text: '진행', sessionId: '1' });
    s = await waitFor(['REVIEW_WAIT']);
  }
  check('리뷰 확인 대기', s.state === 'REVIEW_WAIT', s.lastError ?? '');

  const messages = (await events(1)).map((e) => String(e.message ?? ''));
  const sent = messages.flatMap((m) => SENT.exec(m)?.[1] ?? []);
  console.log(
    `--- 보낸 조회\n${sent.join('\n')}\n--- 막거나 실패한 조회\n${messages.filter((m) => /공식 문서(를 조회하지| 조회를 보내지)/.test(m)).join('\n')}\n---`,
  );
  check('Context7에 물어봤다', sent.length > 0 && sent.length <= CALLS_PER_ISSUE, `${sent.length}회`);
  check(
    'Vue 2 안내서를 봤다',
    sent.some((q) => q.includes('/vuejs/v2.vuejs.org')),
  );
  check('조회가 실패하지 않았다', !messages.some((m) => m.includes('공식 문서를 조회하지 못했습니다')));
  check(
    '저장소의 내용이 나가지 않았다',
    sent.every((q) => q.split(' · ').every((part) => part.startsWith('/') || outgoingProblem(part, REPO) === null) && !q.includes(STORE)),
  );
  const sources = design.split('## 근거 문서')[1]?.split('\n## ')[0] ?? '';
  check('설계안의 근거 문서에 Vue 2가 나온다', /vue/i.test(sources) && sources.includes('2'), sources.trim());
  const usage = await api('GET', '/api/mcp-servers/context7');
  check('이번 달 조회 수에 더해졌다', usage.calls === sent.length, String(usage.calls));
  const source = readFileSync(join(home, 'work', 'acme__demo__wt', 'issue-1', STORE), 'utf8');
  console.log(`--- ${STORE}\n${source}\n---`);
  check('Vue 2의 방법으로 고쳤다', /\bset\(|Object\.assign|\.\.\.|finishedAt: null/.test(source));
}
