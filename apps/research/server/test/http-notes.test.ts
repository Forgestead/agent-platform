import { afterEach, beforeEach, expect, test } from 'bun:test';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import { MEMO_MAX } from '../src/api/research.ts';
import type { AcceptView, ChatChanges, ExperimentView, FindingView, ReferenceView } from '../src/api/views.ts';
import { contextPrompt } from '../src/jobs/context-prompt.ts';
import { type HttpRig, httpRig } from './support/http.ts';

let rig: HttpRig;
beforeEach(() => {
  rig = httpRig({
    lookup: async (a) => ({
      title: a.kind === 'arxiv' ? 'Attention Is All You Need' : 'Deep learning',
      authors: ['A'],
      year: 2017,
      venue: 'arXiv',
      url: a.kind === 'arxiv' ? `https://arxiv.org/abs/${a.id}` : `https://doi.org/${a.doi}`,
      pdfUrl: a.kind === 'arxiv' ? `https://arxiv.org/pdf/${a.id}` : null,
    }),
    download: async (url) => ({ bytes: tinyPdf(['x']), fileName: 'attention.pdf', finalUrl: url }),
  });
});
afterEach(() => rig.close());

test('내 발견: 사람이 적은 한 줄은 출처 「직접」으로 남고, 빈 글과 너무 긴 글은 400', async () => {
  const p = await rig.project();
  const f = await rig.json<FindingView>('POST', `/api/projects/${p.id}/findings`, { text: '  면담: 라벨 노이즈가\n크다  ' }, 201);
  expect(f).toMatchObject({ text: '면담: 라벨 노이즈가 크다', sourceKind: 'USER', sourceId: null, jobId: null });
  expect((await rig.call('POST', `/api/projects/${p.id}/findings`, { text: '  ' })).status).toBe(400);
  expect((await rig.call('POST', `/api/projects/${p.id}/findings`, { text: '가'.repeat(301) })).status).toBe(400);
  const list = await rig.json<FindingView[]>('GET', `/api/projects/${p.id}/findings`);
  expect(list.map((x) => x.sourceKind)).toEqual(['USER']);
});

test('내 메모: 참고 문헌과 실험에 적고 지우며, 문맥에 「내 메모(사람)」 로 실린다', async () => {
  const p = await rig.project();
  const ref = rig.s.references.addLinkOnly(p.id, { title: 'Paper A', url: 'https://x.example/a' }, '링크만');
  const exp = rig.s.experiments.propose(p.id, {
    title: 'E',
    hypothesis: 'h',
    steps: ['a'],
    commands: [],
    metrics: [],
    estimatedMinutes: 1,
  });
  const r = await rig.json<ReferenceView>('PUT', `/api/references/${ref.id}/memo`, { memo: ' 3장의 가정이 우리와 다르다 ' });
  expect(r.memo).toBe('3장의 가정이 우리와 다르다');
  const e = await rig.json<ExperimentView>('PUT', `/api/experiments/${exp.id}/memo`, { memo: '다음엔 시드 3개' });
  expect(e.memo).toBe('다음엔 시드 3개');
  expect((await rig.call('PUT', `/api/experiments/${exp.id}/memo`, { memo: 'x'.repeat(MEMO_MAX + 1) })).status).toBe(400);

  const text = contextPrompt({
    compared: 1,
    project: rig.s.projects.get(p.id),
    researchMd: null,
    references: rig.s.references.list(p.id),
    findings: [],
    todos: [],
    experiments: rig.s.experiments.list(p.id),
  });
  expect(text).toContain('  - 내 메모(사람): 3장의 가정이 우리와 다르다');
  expect(text).toContain('  - 내 메모(사람): 다음엔 시드 3개');

  expect((await rig.json<ReferenceView>('PUT', `/api/references/${ref.id}/memo`, { memo: '   ' })).memo).toBeNull();
});

test('주소로 추가: arXiv 는 PDF 를 받아 분석 접수, PDF 없는 DOI 는 링크만, 같은 문헌은 400', async () => {
  const p = await rig.project();
  const a = await rig.json<AcceptView>('POST', `/api/projects/${p.id}/references/by-address`, { address: 'arXiv:1706.03762' }, 201);
  expect(a).toMatchObject({ linkOnly: false, reference: { title: 'Attention Is All You Need', addedBy: 'USER' } });
  const d = await rig.json<AcceptView>('POST', `/api/projects/${p.id}/references/by-address`, { address: '10.1038/nature14539' }, 201);
  expect(d).toMatchObject({ linkOnly: true, reason: 'PDF 주소가 없습니다.' });
  const again = await rig.call('POST', `/api/projects/${p.id}/references/by-address`, { address: 'https://arxiv.org/abs/1706.03762' });
  expect(again.status).toBe(400);
  expect((await rig.call('POST', `/api/projects/${p.id}/references/by-address`, { address: 'hello' })).status).toBe(400);
});

test('바뀐 내용: 대화가 고친 자리와 명령 출력을 작업마다 읽는다', async () => {
  const p = await rig.project();
  rig.respond(async (req) => {
    const input = { file_path: `${req.cwd}/notes.md`, old_string: 'a', new_string: 'b' };
    req.onActivity?.('TOOL', 'Edit notes.md', JSON.stringify({ toolUseId: 'e1', name: 'Edit', input }), { toolUseId: 'e1' });
    req.onActivity?.('TOOL', 'Bash ls', JSON.stringify({ toolUseId: 'b1', name: 'Bash', input: { command: 'ls' } }), { toolUseId: 'b1' });
    req.onActivity?.('TOOL_RESULT', '↳ notes.md', 'notes.md\n', { toolUseId: 'b1' });
    return { text: '고쳤다' };
  });
  const turn = await rig.json<{ jobId: number }>('POST', `/api/projects/${p.id}/chat`, { message: '고쳐 줘', mode: 'WEB' }, 202);
  await rig.idle();
  const ch = await rig.json<ChatChanges>('GET', `/api/jobs/${turn.jobId}/changes`);
  expect(ch.edits).toEqual([{ path: 'notes.md', kind: 'edit', hunks: [{ before: 'a', after: 'b' }], truncated: false }]);
  expect(ch.commands.map((c) => [c.command, c.outputTail])).toEqual([['ls', 'notes.md']]);
});

test('보고서: 기록에서 Markdown 을 만들어 내려받는다(질문, 최근 7일, 실험 표와 판정, 발견, 참고 문헌, 메모, 할 일)', async () => {
  const p = await rig.project('보고서/시험');
  const s = rig.s;
  const ref = s.references.addLinkOnly(p.id, { title: 'Paper | A', year: 2020, url: 'https://x.example/a' }, '링크만');
  s.references.setMemo(ref.id, '가정이 다르다');
  const exp = s.experiments.propose(p.id, {
    title: '기준선',
    hypothesis: 'h1',
    steps: ['a'],
    commands: [],
    metrics: [],
    estimatedMinutes: 1,
  });
  s.experiments.approve(exp.id);
  s.experiments.markRunning(exp.id, 1);
  s.experiments.recordResult(p.id, {
    experimentId: exp.id,
    status: 'SUCCESS',
    verdict: 'SUPPORTED',
    metrics: [{ name: 'acc', value: 0.8123456, unit: '%' }],
    artifacts: [],
    conclusion: '좋다\n둘째 줄',
    reproduction: { commands: [], environment: [] },
  });
  s.records.addFinding(p.id, { text: '면담 결과', sourceKind: 'USER', sourceId: null });
  s.records.addTodo(p.id, '그림 그리기', 'USER');
  const res = await rig.call('GET', `/api/projects/${p.id}/report`);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
  const disposition = res.headers.get('content-disposition') ?? '';
  expect(disposition).toStartWith('attachment; filename="report.md"');
  expect(decodeURIComponent(disposition.split("UTF-8''")[1] ?? '')).toMatch(/^보고서_시험-보고서-\d{4}-\d{2}-\d{2}\.md$/);
  const md = await res.text();
  expect(md).toContain('# 연구 보고서: 보고서/시험');
  expect(md).toContain('## 최근 7일');
  expect(md).toContain('- 실험 001 「기준선」: 완료, 결과 예상대로');
  expect(md).toContain('- 발견(직접): 면담 결과');
  expect(md).toContain('| 001 | 기준선 | 완료 | 예상대로 | acc 0.812346 % |');
  expect(md).toContain('- 결론: 좋다 둘째 줄');
  expect(md).toContain('| Paper \\| A | 2020 | 링크만 | - | - |');
  expect(md).toContain('내 메모: 가정이 다르다');
  expect(md).toContain('- [ ] 그림 그리기');
});
