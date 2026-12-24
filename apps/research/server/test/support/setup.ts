import type { ClaimProposal, DirectionDraft } from '../../src/api/setup.ts';

/** `propose_claims` 입력의 작은 꼴. */
export const PROPOSAL = {
  summary: '캐시 크기를 바꿔 지연을 쟀다.',
  candidates: [
    {
      claim: '캐시를 두 배로 늘리면 꼬리 지연이 줄어든다.',
      basis: '예비 측정에서 줄었다.',
      support: 'PARTIAL',
      evidence: [{ text: 'P99 20% 감소', kind: 'MEASURED', source: 'results/latency.csv' }],
      missing: ['부하를 바꾼 반복 실험'],
      risk: '효과가 작을 수 있다.',
    },
    {
      claim: '캐시 크기는 평균 지연에 영향을 주지 않는다.',
      basis: '평균은 그대로였다.',
      support: 'NONE',
      evidence: [],
      missing: ['평균 지연 측정'],
      risk: '차이가 없다는 주장은 반복이 많이 필요하다.',
    },
  ],
  recommended: 0,
  reason: '이미 잰 결과가 있다.',
  questions: ['투고처를 정했나요?'],
  terms: [{ term: '꼬리 지연', meaning: '가장 느린 1% 요청의 지연' }],
} satisfies ClaimProposal;

/** `save_direction` 입력의 작은 꼴. */
export const DRAFT = {
  question: '캐시 크기가 꼬리 지연을 얼마나 줄이는가?',
  method: '캐시 크기만 바꿔 같은 부하를 반복한다.',
  contribution: '캐시 크기를 정하는 기준.',
  notClaims: ['새 캐시 알고리즘을 제안하지 않는다'],
  subclaims: [
    { title: '꼬리 지연이 준다', statement: '캐시가 두 배면 P99 가 줄어든다.' },
    { title: '부하와 무관하다', statement: '부하가 달라도 줄어든다.' },
  ],
  evidence: [{ title: '예비 측정', claims: [1], kind: '실측', direction: '지지', value: 'P99 20% 감소', files: ['results/latency.csv'] }],
  scope: [
    { title: '반복 실험', class: '본류', claims: [1, 2], reason: '주장을 직접 받친다' },
    { title: '다른 캐시 정책', class: '후속', claims: [], reason: '이 주장과 무관하다' },
  ],
  criteria: [
    { title: 'P99 비교', claim: 1, compare: '1배와 2배', metric: 'P99', repeats: '10회', threshold: '10% 이상 줄면 지지' },
    { title: '부하별 비교', claim: 2, compare: '부하 셋', metric: 'P99', repeats: '10회', threshold: '셋 모두 줄면 지지' },
  ],
  outline: [{ section: '실험', role: 'H1 과 H2 를 보인다' }],
  resultPaths: ['results'],
  paperPaths: ['paper/'],
  terms: [{ term: 'P99', meaning: '느린 쪽 1% 경계 | 백분위' }],
} satisfies DirectionDraft;
