import type { ClaimStatus } from '@api/harness.ts';
import type { PaperView } from '@api/paper.ts';
import type { Stage } from '@api/research.ts';
import type { OverviewView } from '@api/views.ts';

import { omissionCount } from '../study/paper.ts';

/** 지금 단계에서 볼 숫자 네 개(순수 함수, 시험: test/overview-home.test.ts). */

export interface StageNumber {
  readonly label: string;
  readonly value: string;
  /** 값 뒤에 작게 적는 것(전체 수나 단위). */
  readonly unit: string;
  /** 0~1. 전체에서 얼마나 했는지 셀 수 있을 때만. */
  readonly done: number | null;
  readonly href: string;
}

const PAPER_STAGES: readonly Stage[] = ['WRITING', 'SUBMISSION', 'REVIEW'];
/** 원고를 읽어야 셀 수 있는 단계인가. */
export const needsPaper = (stage: Stage) => PAPER_STAGES.includes(stage);

export function stageNumbers(d: {
  readonly stage: Stage;
  readonly counts: OverviewView['counts'];
  readonly claims: readonly ClaimStatus[];
  readonly paper: PaperView | null;
  readonly venues: number;
}): StageNumber[] {
  const { counts: c, paper } = d;
  if (needsPaper(d.stage) && paper !== null && paper.sentences.length > 0) {
    const checked = paper.counts.OK + paper.counts.ACCEPTED;
    return [
      ratio('근거를 확인한 문장', checked, paper.sentences.length, '', '/?view=paper'),
      count('수정할 문장', paper.counts.PROBLEM, '개', '/?view=paper'),
      count('원고에 빠진 내용', omissionCount(paper), '개', '/?view=paper'),
      d.venues === 0
        ? { label: '투고처', value: '없음', unit: '', done: null, href: '/?view=submit' }
        : count('투고처', d.venues, '곳', '/?view=submit'),
    ];
  }
  const papers = ratio('분석한 문헌', c.referencesDone, c.referencesTotal, '편', '/literature?tab=library');
  const backed = ratio('근거가 있는 주장', d.claims.filter((x) => x.standing === 'SUPPORTED').length, d.claims.length, '개', '/?view=map');
  const findings = count('발견', c.findings, '개', '/?view=journal');
  return d.stage === 'TOPIC' || d.stage === 'LITERATURE'
    ? [papers, count('새 문헌 후보', c.candidatesPending, '편', '/literature?tab=search'), findings, backed]
    : [
        backed,
        count('완료한 실험', c.experimentsDone, '개', '/experiments'),
        c.experimentsFailed > 0
          ? count('실패한 실험', c.experimentsFailed, '개', '/experiments')
          : count('진행 중인 실험', c.experimentsActive, '개', '/experiments'),
        papers,
      ];
}

function count(label: string, n: number, unit: string, href: string): StageNumber {
  return { label, value: String(n), unit, done: null, href };
}

function ratio(label: string, n: number, total: number, unit: string, href: string): StageNumber {
  return { label, value: String(n), unit: `/ ${total}${unit}`, done: total === 0 ? null : n / total, href };
}
