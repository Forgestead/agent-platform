import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import { EXPERIMENT_STATUSES } from '../src/api/research.ts';
import { canTransition } from '../src/experiment/experiment-service.ts';
import { experimentDir, experimentSlug } from '../src/experiment/plan-md.ts';
import { type Fixture, fixture } from './support/fixture.ts';
import { services, type TestServices } from './support/services.ts';

let f: Fixture;
let s: TestServices;
beforeEach(() => {
  f = fixture();
  s = services(f);
});
afterEach(() => f.cleanup());

const plan = { title: 'Learning-Rate Sweep (v2)', hypothesis: 'h', steps: ['a'], commands: [], metrics: ['acc'], estimatedMinutes: 5 };

test('상태 전이 표: PLANNED -> APPROVED -> RUNNING -> DONE/FAILED, 중단은 ABORTED, 끝난 것은 그대로', () => {
  const allowed = EXPERIMENT_STATUSES.flatMap((from) =>
    EXPERIMENT_STATUSES.filter((to) => canTransition(from, to)).map((to) => `${from}->${to}`),
  );
  expect(allowed.sort()).toEqual(
    [
      'PLANNED->PLANNED',
      'PLANNED->APPROVED',
      'PLANNED->ABORTED',
      'APPROVED->RUNNING',
      'APPROVED->ABORTED',
      'APPROVED->FAILED',
      'RUNNING->DONE',
      'RUNNING->FAILED',
      'RUNNING->ABORTED',
    ].sort(),
  );
});

test('승인, 실행 시작, 다시 승인 거부, 실행 중 재계획 거부', () => {
  const p = f.project();
  const exp = s.experiments.propose(p.id, plan);
  expect(exp).toMatchObject({ status: 'PLANNED', slug: 'learning-rate-sweep-v2' });
  expect(experimentDir(exp)).toBe('experiments/001-learning-rate-sweep-v2');
  expect(s.experiments.approve(exp.id).status).toBe('APPROVED');
  expect(() => s.experiments.approve(exp.id)).toThrow('APPROVED 에서 APPROVED 로 바꿀 수 없습니다');
  const running = s.experiments.markRunning(exp.id, 5);
  expect(running).toMatchObject({ status: 'RUNNING', runJobId: 5 });
  expect(running.startedAt).not.toBeNull();
  expect(() => s.experiments.propose(p.id, plan, null, exp.id)).toThrow('RUNNING 에서 PLANNED');
  expect(() => s.experiments.markRunning(exp.id, 6)).toThrow('RUNNING 에서 RUNNING');
});

test('실행이 기록 없이 끝나면 FAILED, 끝난 실험은 다시 닫지 않는다', () => {
  const p = f.project();
  const exp = s.experiments.propose(p.id, plan);
  s.experiments.approve(exp.id);
  s.experiments.markRunning(exp.id, 1);
  expect(s.experiments.closeRun(exp.id, 'FAILED', '기록 없음')).toMatchObject({ status: 'FAILED', conclusion: '기록 없음' });
  expect(s.experiments.closeRun(exp.id, 'ABORTED', '중단').status).toBe('FAILED');
});

test('계획 버리기는 PLANNED 만', () => {
  const p = f.project();
  const exp = s.experiments.propose(p.id, plan);
  expect(s.experiments.discard(exp.id).status).toBe('ABORTED');
  expect(() => s.experiments.discard(exp.id)).toThrow('계획 단계의 실험만');
});

test('Windows 에서는 승인하지 않는다(상태 그대로)', () => {
  const win = services(f, { windows: true });
  const p = f.project();
  const exp = win.experiments.propose(p.id, plan);
  expect(() => win.experiments.approve(exp.id)).toThrow('Windows 에서는 실험을 실행하지 않습니다');
  expect(win.experiments.get(exp.id).status).toBe('PLANNED');
});

test('experiments/ 나 plan.md 가 밖을 가리키는 링크면 계획 파일을 쓰지 않는다', () => {
  const outside = f.tempDir('ra-outside-');
  const p = f.project();
  symlinkSync(outside, join(p.root, 'experiments'));
  expect(() => s.experiments.propose(p.id, plan)).toThrow('experiments 가 링크라');
  expect(readdirSync(outside)).toEqual([]);

  const q = f.project('둘째');
  mkdirSync(join(q.root, 'experiments/001-learning-rate-sweep-v2'), { recursive: true });
  writeFileSync(join(outside, 'victim.md'), '밖의 파일');
  symlinkSync(join(outside, 'victim.md'), join(q.root, 'experiments/001-learning-rate-sweep-v2/plan.md'));
  expect(() => s.experiments.propose(q.id, plan)).toThrow('plan.md 가 링크라');
  expect(readFileSync(join(outside, 'victim.md'), 'utf8')).toBe('밖의 파일');
});

test('이름: 영문이 없으면 exp, 길면 40자', () => {
  expect(experimentSlug('학습률 실험')).toBe('exp');
  expect(experimentSlug('a'.repeat(60)).length).toBe(40);
});
