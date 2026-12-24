import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { Check } from '../api/harness.ts';
import type { CheckedMetric, ExperimentCheck, MetricValue, Verdict } from '../api/research.ts';
import type { ExperimentRow } from '../db/schema.ts';
import { makeRunTempDir } from '../jobs/run-temp.ts';
import { experimentDir } from './plan-md.ts';
import { resultMdPath } from './result-md.ts';

/** 직접 실행한 실험의 독립 검증. 값의 비교는 Claude 가 아니라 서버가 한다. */

export interface CheckInput {
  readonly metrics: readonly { readonly name: string; readonly value: number | null; readonly how: string }[];
  readonly verdict: Verdict;
  readonly note: string;
  /** 하나도 계산하지 못한 이유. 계산했으면 빈 글. */
  readonly blocked: string;
}

/** 다시 계산한 값을 기록한 지표와 짝짓는다. */
export function checkedResult(recorded: readonly MetricValue[], input: CheckInput): ExperimentCheck {
  const mine = new Map(input.metrics.map((m) => [m.name, m]));
  const missing = recorded.filter((m) => !mine.has(m.name)).map((m) => m.name);
  if (missing.length > 0 && input.blocked === '') {
    throw new InputError(
      `지표마다 다시 계산한 값을 적어야 합니다. 빠진 지표: ${missing.join(', ')}. 계산할 수 없으면 value를 null로 두고 how에 이유를 적으세요.`,
    );
  }
  const metrics = recorded.map((m) => {
    const found = mine.get(m.name);
    return { name: m.name, unit: m.unit, mine: found?.value ?? null, theirs: m.value, how: found?.how ?? '' };
  });
  const none = recorded.length > 0 && metrics.every((m) => m.mine === null);
  return {
    state: input.blocked !== '' || none ? 'BLOCKED' : 'DONE',
    metrics,
    verdict: input.verdict,
    note: input.blocked === '' ? input.note : input.blocked,
    at: Date.now(),
  };
}

/** 같은 값인가. 기록한 자릿수로 반올림해 같거나 0.5% 안이면 같다고 본다. */
export function sameMetric(m: Pick<CheckedMetric, 'mine' | 'theirs'>): boolean {
  if (m.mine === null) {
    return false;
  }
  const digits = (String(m.theirs).split('.')[1] ?? '').replace(/e.*$/, '').length;
  return Math.abs(m.mine - m.theirs) <= Math.max(Math.abs(m.theirs) * 0.005, 0.5 * 10 ** -digits * 1.0001);
}

/** 화면과 문맥에 보일 검증 표시. 결과가 없는 실험이면 null. 사람이 고친 판정은 사람의 것이라 견주지 않는다. */
export function experimentCheck(e: Pick<ExperimentRow, 'status' | 'checked' | 'verdict' | 'verdictBy'>): Check | null {
  if (e.status !== 'DONE') {
    return null;
  }
  const c = e.checked;
  if (c === null) {
    return { label: '검증 전', tone: 'plain' };
  }
  if (c.state === 'PENDING') {
    return { label: '검증 중', tone: 'busy' };
  }
  if (c.state === 'BLOCKED') {
    return { label: '검증하지 못함', tone: 'wait' };
  }
  const same = c.metrics.every(sameMetric) && (e.verdictBy === 'USER' || c.verdict === e.verdict);
  return same ? { label: '검증 통과', tone: 'ok' } : { label: '검증에서 다름', tone: 'bad' };
}

/** 결론(`result.md`)을 뺀 실험 폴더와 만든 파일만 옮긴 임시 폴더. 쓴 쪽이 지우고, 죽어 남은 것은 기동 때 치운다. */
export function blindFolder(root: string, exp: ExperimentRow): string {
  const out = makeRunTempDir();
  const dir = experimentDir(exp);
  const hidden = basename(resultMdPath(exp));
  for (const rel of [dir, ...(exp.artifacts ?? []).filter((a) => !a.startsWith(`${dir}/`))]) {
    const from = join(root, rel);
    if (existsSync(from)) {
      mkdirSync(dirname(join(out, rel)), { recursive: true });
      cpSync(from, join(out, rel), { recursive: true, filter: (src) => src !== join(root, dir, hidden) });
    }
  }
  return out;
}
