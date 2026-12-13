import { afterEach, beforeEach, expect, test } from 'bun:test';

import { labeledFinding } from '../src/project/overview.ts';
import { type Fixture, fixture } from './support/fixture.ts';
import { type JobRig, jobRig } from './support/jobs.ts';

let f: Fixture;
let rig: JobRig;
beforeEach(() => {
  f = fixture();
  rig = jobRig(f);
});
afterEach(async () => {
  await rig.jobs.close();
  f.cleanup();
});

test('대화 발견의 출처 이름: 지금 종류 이름(「대화(실행)」, 「대화(웹)」)과 0.3.0 앞의 「대화」 머리를 떼고 글만', () => {
  const p = f.project();
  const scope = String(p.id);
  const input = { projectId: p.id, message: 'm' };
  const label = (kind: string, title: string) => {
    const job = rig.jobs.store.insert({ scope, kind, title, input });
    const finding = rig.s.records.addFinding(p.id, { text: title, sourceKind: 'CHAT', sourceId: String(job.id) }, job.id);
    return labeledFinding(rig.s, rig.jobs, finding).sourceLabel;
  };
  expect(label('CHAT_RUN', '대화(실행): pytest 돌려 줘')).toBe('pytest 돌려 줘');
  expect(label('CHAT', '대화(웹): 관련 논문 찾아 줘')).toBe('관련 논문 찾아 줘');
  expect(label('CHAT', '대화: 옛 질문: 콜론 포함')).toBe('옛 질문: 콜론 포함');
});
