import type { ApprovalOption, ClaimStatus } from '../api/harness.ts';
import type { ClaimMark } from './loop-progress.ts';

/** 연구의 결과가 정해지는 순간을 찾는다(순수 계산, 시험: gates.test.ts). 주장의 처지가 바뀐 바퀴에서만 묻는다. */

export interface ResultAsk {
  readonly title: string;
  readonly reason: string;
  readonly proposal: string;
  readonly claims: string[];
  readonly options: ApprovalOption[];
}

const AGAINST: readonly ApprovalOption[] = [
  { label: '더 확인하기', effect: '이 주장의 근거를 더 모은 뒤 다시 정합니다.' },
  { label: '주장을 좁히기', effect: '성립하는 조건으로 주장을 좁힌 문장을 제안받아 다시 결정합니다.' },
  { label: '반박된 결과 받아들이기', effect: '이 주장은 성립하지 않는 것으로 두고, 핵심 주장과 원고를 그에 맞게 고치는 제안을 받습니다.' },
];
const SETTLED: readonly ApprovalOption[] = [
  { label: '결과 확정하기', effect: '이 결과로 원고를 쓰기 시작합니다.' },
  { label: '약한 곳 더 확인하기', effect: '근거가 가장 약한 주장을 더 확인한 뒤 다시 묻습니다.' },
];

const line = (s: ClaimStatus) =>
  `- ${s.id} ${s.title}: 지지 ${s.support.total}건(검증 ${s.support.verified}건), 반박 ${s.refute.total}건(검증 ${s.refute.verified}건)`;

export function resultAsks(before: Readonly<Record<string, ClaimMark>>, statuses: readonly ClaimStatus[]): ResultAsk[] {
  const changed = statuses.filter((s) => before[s.id] !== undefined && before[s.id]?.standing !== s.standing);
  const against = changed.filter((s) => (s.standing === 'REFUTED' || s.standing === 'MIXED') && s.refute.verified > 0);
  if (against.length > 0) {
    return against.map((s) => ({
      title: s.standing === 'REFUTED' ? `${s.id}의 근거가 주장을 반박합니다` : `${s.id}의 근거가 서로 엇갈립니다`,
      reason: `${s.title}. 검증을 통과한 반박 근거가 ${s.refute.verified}건 있습니다. 방향을 어떻게 할지 선택해 주세요.`,
      proposal: line(s),
      claims: [s.id],
      options: [...AGAINST],
    }));
  }
  const done = changed.length > 0 && statuses.every((s) => s.standing === 'SUPPORTED' && s.support.verified > 0);
  return done
    ? [
        {
          title: '모든 하위 주장이 검증된 근거로 지지됩니다',
          reason: '핵심 주장의 결과를 확정하고 원고를 쓸 수 있습니다. 더 확인할 곳이 있으면 먼저 확인합니다.',
          proposal: statuses.map(line).join('\n'),
          claims: ['CC'],
          options: [...SETTLED],
        },
      ]
    : [];
}
