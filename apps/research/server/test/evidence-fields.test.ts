import { expect, test } from 'bun:test';

import type { HarnessTaskRow } from '../src/db/schema.ts';
import { rawResults } from '../src/harness/blind.ts';
import { evidenceFiles, evidenceValue, parseEntries } from '../src/harness/governance.ts';
import { researchMap } from '../src/harness/research-map.ts';
import { readSnapshot } from '../src/harness/snapshot.ts';
import { taskNotes } from '../src/harness/task-notes.ts';
import { answersPrompt } from '../src/rebuttal/rebuttal-prompts.ts';
import { renderFiles } from '../src/setup/render.ts';
import { DRAFT, PROPOSAL } from './support/setup.ts';

/** 플랫폼이 만드는 양식 그대로 읽는다. 시험용 문서를 손으로 적으면 양식과 어긋난 것을 놓친다. */
const snapshot = () => {
  const made = new Map(
    renderFiles({
      name: '캐시 연구',
      brief: { topic: '캐시', done: '', venue: '', limits: '', deadline: '', aiPolicy: '' },
      claim: PROPOSAL.candidates[0]!.claim,
      proposal: PROPOSAL,
      draft: DRAFT,
      today: '2026-12-25',
      hasClaudeMd: false,
      hasResearchMd: false,
    }).map((f) => [f.path, f.text]),
  );
  return readSnapshot(async (p) => made.get(p) ?? null);
};

test('새 연구의 근거 값과 파일이 연구 지도, 작업 자료, 답변 초안에 실린다', async () => {
  const snap = await snapshot();
  const map = researchMap({
    snap,
    verified: new Set(),
    trials: [],
    tasks: [],
    decisions: [],
    papers: () => ({ support: 0, refute: 0, overlap: 0 }),
  });
  expect(map.claims[0]?.evidence[0]?.source).toBe('results/latency.csv');

  const notes = taskNotes({
    task: { id: 1, claims: ['H1'] } as HarnessTaskRow,
    snap,
    verified: new Set(),
    decisions: [],
    tasks: [],
    report: () => null,
    runs: [],
    papers: () => '',
  });
  expect(notes).toContain('값: P99 20% 감소. 파일: results/latency.csv');

  expect(answersPrompt({ venue: '학회', comments: [], changes: [], evidence: snap.evidence })).toContain('예비 측정: P99 20% 감소');
});

test('다른 이름으로 적은 근거도 읽는다', () => {
  const [e] = parseEntries('## E1 근거\n- 내용: 12ms\n- 근거: docs/a.md\n');
  expect([evidenceValue(e!), evidenceFiles(e!)]).toEqual(['12ms', 'docs/a.md']);
});

test('결과를 두는 자리를 적지 않은 연구는 폴더 이름으로 원시 결과를 가린다', () => {
  const changed = ['code/chain/results/a.csv', 'experiments/1/b.csv', 'code/results.py', 'docs/a.md'];
  expect(rawResults(changed, [], [])).toEqual(['code/chain/results/a.csv', 'experiments/1/b.csv']);
  expect(rawResults(changed, ['docs/'], [])).toEqual(['docs/a.md']);
});
