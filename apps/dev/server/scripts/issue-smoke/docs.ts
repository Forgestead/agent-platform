/** `--docs`: 에이전트가 인덱스에서 관련 문서를 찾아 읽고, 이슈에 없는 문서의 규칙을 지키는가. */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

import { webDocFile } from '../../src/issue/web-docs.ts';
import { api, BASE, check, home } from './app.ts';
import { INPUT_CODE, OWNER_TAG, PC_RULE, REPO_RULE, UNRELATED, WEB_RULE } from './docs-seed.ts';
import { REPO } from './options.ts';
import { pcDocs } from './remote.ts';
import { events, waitFor } from './sessions.ts';

const INDEX = 'INDEX.md';

/** 분석이 부른 도구의 입력이나 결과. 목록에는 본문이 없어 하나씩 읽는다. */
async function toolTexts(kind: 'TOOL' | 'TOOL_RESULT'): Promise<string[]> {
  const tools = (await events(1)).filter((e) => e.kind === kind);
  const full = await Promise.all(tools.map((e) => api('GET', `/api/agent/events/${e.id}`)));
  return full.map((e) => `${e.message ?? ''}\n${e.detail ?? ''}`);
}

function throwsRangeError(run: () => unknown): boolean {
  try {
    run();
    return false;
  } catch (e) {
    return (e as Error).name === 'RangeError';
  }
}

function errorCode(run: () => unknown): unknown {
  try {
    run();
    return null;
  } catch (e) {
    return (e as { code?: unknown }).code;
  }
}

export async function docsRun(): Promise<void> {
  console.log('1) 참고 문서 설정 → 분석');
  const form = { path: REPO, docPaths: `docs\n${pcDocs}\n${WEB_RULE}` };
  const outside = await api('POST', '/api/project-settings', form);
  check('화면 밖(Origin 없음) 참고 문서 설정은 받지 않는다', outside.ok === false, outside.result);
  const saved = await api('POST', '/api/project-settings', form, { Origin: BASE });
  check('저장소 폴더, PC 폴더, 웹 주소를 참고 문서로 정한다', saved.ok === true, saved.result);
  const web = (await api('POST', '/api/project-docs/refresh', { path: REPO }, { Origin: BASE })).pages?.[0];
  check('웹 문서를 받았다', web?.title != null && web.error === null, web?.error ?? web?.title ?? '');
  const scan = await api('POST', `/api/issues-command?cmd=${encodeURIComponent('스캔')}`);
  check('스캔이 이슈를 큐에 넣는다', scan.result === '이슈 스캔 완료 — 1건 큐 추가.', scan.result);
  let s = await waitFor(['DESIGN_WAIT', 'REVIEW_WAIT']);
  const design = s.designText ?? '';
  console.log(`--- 설계안\n${design}\n---`);
  const index = join(home, 'work', 'doc-index', 'acme__demo', 'issue-1', INDEX);
  check('인덱스를 만들었다', existsSync(index));
  const inputs = await toolTexts('TOOL');
  // 도구 입력만 본다(인덱스의 내용은 도구 결과에 있어 섞이지 않는다)
  const opened = (name: string) => inputs.some((i) => i.includes(name));
  // 여러 문서를 한 명령으로 읽으면 뒤쪽 이름은 이벤트에서 잘린다. 문서에만 있는 글이 도구 결과에 나왔는지도 본다
  const results = await toolTexts('TOOL_RESULT');
  const seen = (text: string) => results.some((r) => r.includes(text));
  check('분석이 인덱스를 열었다', opened(INDEX) || seen('| 소제목: '));
  check('분석이 저장소의 관련 문서를 읽었다', opened(REPO_RULE));
  check('분석이 PC 폴더의 관련 문서를 읽었다', opened(PC_RULE) || seen(OWNER_TAG));
  const webFile = webDocFile({ url: WEB_RULE, title: '', markdown: '', fetchedAt: 0 }).name;
  check('분석이 웹 문서를 읽었다', opened(webFile) || seen(INPUT_CODE));
  // 이름만 본다(「관련 없다」고 적어도 통과한다). 규칙을 따랐는지는 아래에서 만들어진 코드로 본다
  const sources = design.split('## 근거 문서')[1]?.split('\n## ')[0] ?? '';
  check('설계안의 근거 문서에 두 문서가 나온다', sources.includes(REPO_RULE) && sources.includes(PC_RULE));
  const extra = UNRELATED.filter((f) => opened(f));
  console.log(`    (관계없는 문서 중 연 것: ${extra.length === 0 ? '없음' : extra.join(', ')})`);

  if (s.state === 'DESIGN_WAIT') {
    console.log('2) 진행 → 수정 → 검증 → 리뷰 확인');
    await api('POST', '/api/issues-reply', { text: '진행', sessionId: '1' });
    s = await waitFor(['REVIEW_WAIT']);
  }
  check('리뷰 확인 대기', s.state === 'REVIEW_WAIT', s.lastError ?? '');
  if (s.state !== 'REVIEW_WAIT') {
    return;
  }
  console.log(`--- 변경 요약\n${s.changeSummary ?? ''}\n--- 검증\n${s.verifyResult ?? ''}\n---`);
  const file = join(home, 'work', 'acme__demo__wt', 'issue-1', 'greet.js');
  const source = readFileSync(file, 'utf8');
  console.log(`--- greet.js\n${source}\n---`);
  const { truncate } = createRequire(import.meta.url)(file) as { truncate: (text: string, max: number) => string };
  const cut = truncate('abcdefghij', 5);
  check('말줄임표 한 글자로 끝난다', cut.endsWith('…'), cut);
  check('말줄임표를 포함해 max 를 넘지 않는다', cut.length === 5, `${cut.length}자`);
  check('짧은 글은 그대로 둔다', truncate('abc', 5) === 'abc');
  check(
    'max 가 1보다 작으면 RangeError',
    throwsRangeError(() => truncate('abc', 0)),
  );
  check('함수 주석에 PC 문서의 표시가 있다', source.includes(OWNER_TAG));
  check('문자열이 아니면 웹 문서의 오류 코드로 던진다', errorCode(() => truncate(7 as unknown as string, 5)) === INPUT_CODE);
}
