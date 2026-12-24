/** 현황 맨 위 「확인할 일」의 링크 계산(순수 함수, 시험: test/waiting.test.ts). */
import { REFERENCE_STATUS_LABELS } from '@api/research.ts';
import type { OverviewView } from '@api/views.ts';

import { pad3 } from '../../lib/format.ts';
import { hrefOf } from '../../lib/router.ts';

export interface WaitingItem {
  readonly key: 'experiments' | 'runs' | 'candidates' | 'references';
  /** 무엇이 몇 개인지. */
  readonly label: string;
  readonly count: number;
  /** 누르면 가는 곳. */
  readonly href: string;
  /** 무엇을 하면 되는지와 대상 이름(풍선 글, 읽기 프로그램). */
  readonly hint: string;
}

/** 이름 앞 3개와 나머지 수. */
function names(list: readonly string[]): string {
  const head = list.slice(0, 3).join(', ');
  return list.length > 3 ? `${head} 외 ${list.length - 3}개` : head;
}

/**
 * 사람이 해야 다음으로 넘어가는 것: 승인을 기다리는 실험, 추가/무시를 기다리는 검색 후보, 분석이 실패한 참고 문헌.
 * 있는 것만 돌려준다. 대상이 하나면 그것으로 바로 간다.
 */
export function waitingItems(w: OverviewView['waiting']): WaitingItem[] {
  const out: WaitingItem[] = [];
  const [exp] = w.experiments;
  if (exp !== undefined) {
    out.push({
      key: 'experiments',
      label: `실험 계획 승인 ${w.experiments.length}건`,
      count: w.experiments.length,
      href: hrefOf('experiments', { id: w.experiments.length === 1 ? exp.id : null }),
      hint: `계획을 보고 승인하거나 수정하세요: ${names(w.experiments.map((e) => `#${pad3(e.no)} ${e.title}`))}`,
    });
  }
  const [run] = w.runs;
  if (run !== undefined) {
    out.push({
      key: 'runs',
      label: `시작하지 못한 실험 ${w.runs.length}건`,
      count: w.runs.length,
      href: hrefOf('experiments', { run: w.runs.length === 1 ? run.id : null }),
      hint: run.text,
    });
  }
  if (w.candidates > 0) {
    out.push({
      key: 'candidates',
      label: `새 문헌 후보 ${w.candidates}편`,
      count: w.candidates,
      href: hrefOf('literature', { tab: 'search' }),
      hint: '검색 후보를 서재에 추가하거나 무시하세요',
    });
  }
  const [ref] = w.failedReferences;
  if (ref !== undefined) {
    out.push({
      key: 'references',
      label: `문헌 ${REFERENCE_STATUS_LABELS.FAILED} ${w.failedReferences.length}편`,
      count: w.failedReferences.length,
      href: hrefOf('literature', { tab: 'library', ref: ref.id }),
      hint: `다시 분석하거나 삭제하세요: ${names(w.failedReferences.map((r) => r.title))}`,
    });
  }
  return out;
}
