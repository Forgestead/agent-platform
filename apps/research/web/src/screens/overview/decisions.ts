import type { ApprovalKind, ApprovalView } from '@api/harness.ts';
import type { Ask, Stage } from '@api/research.ts';
import type { ClaimCheckView, OverviewView } from '@api/views.ts';

import { pad3 } from '../../lib/format.ts';
import { hrefOf } from '../../lib/router.ts';

/** 「결정할 것」의 목록(순수 함수, 시험: test/decisions.test.ts). 방향 점검의 질문, 승인 요청, 승인을 기다리는 실험을 한 줄로 모은다. */

export interface Decision {
  /** 결정 화면의 주소(`/?decide=<key>`). 실험은 실험 화면에서 정하므로 null. */
  readonly key: string | null;
  readonly href: string;
  readonly stage: Stage;
  readonly question: string;
  /** 추천하는 선택지. 추천이 없거나 알 수 없으면 null. */
  readonly recommend: string | null;
  readonly note: string;
  readonly source: { readonly type: 'ask'; readonly ask: Ask } | { readonly type: 'approval'; readonly approval: ApprovalView } | null;
}

/** 승인 종류가 연구의 어느 단계에 걸리는가. 여기 없으면 지금 단계의 일로 본다. */
const APPROVAL_STAGES: Readonly<Partial<Record<ApprovalKind, Stage>>> = {
  charter: 'HYPOTHESIS',
  scope: 'HYPOTHESIS',
  criteria: 'DESIGN',
  result: 'ANALYSIS',
  dispute: 'ANALYSIS',
};

const decideHref = (key: string) => hrefOf('overview', { decide: key });

export function decisionsOf(d: {
  readonly stage: Stage;
  readonly asks: readonly Ask[];
  readonly approvals: readonly ApprovalView[];
  readonly waiting: Pick<OverviewView['waiting'], 'experiments' | 'runs'>;
}): Decision[] {
  const approvals = d.approvals
    .filter((a) => a.state === 'PENDING')
    .map((approval): Decision => {
      const key = `approval-${approval.id}`;
      return {
        key,
        href: decideHref(key),
        stage: APPROVAL_STAGES[approval.kind] ?? d.stage,
        question: approval.title,
        recommend: null,
        note: firstSentence(approval.reason),
        source: { type: 'approval', approval },
      };
    });
  const asks = d.asks
    .filter((a) => a.answer === null)
    .map((ask): Decision => {
      const key = `ask-${ask.id}`;
      return {
        key,
        href: decideHref(key),
        stage: ask.stage,
        question: ask.question,
        recommend: ask.recommend === null ? null : (ask.options[ask.recommend]?.label ?? null),
        note: ask.why,
        source: { type: 'ask', ask },
      };
    });
  const experiments = d.waiting.experiments.map((e): Decision => ({
    key: null,
    href: hrefOf('experiments', { id: e.id }),
    stage: 'DESIGN',
    question: `실험 #${pad3(e.no)} 계획을 승인할까요?`,
    recommend: null,
    note: e.title,
    source: null,
  }));
  const runs = d.waiting.runs.map((r): Decision => ({
    key: null,
    href: hrefOf('experiments', { run: r.id }),
    stage: 'EXPERIMENT',
    question: '시작하지 못한 실험이 있습니다',
    recommend: null,
    note: r.text,
    source: null,
  }));
  return [...approvals, ...asks, ...experiments, ...runs];
}

/** 목록의 한 줄에는 첫 문장만 보인다. 소수점과 줄임말에서 끊지 않게 마침표 뒤에 빈칸이 있을 때만 끊는다. */
export function firstSentence(text: string): string {
  const line = text.trim().split('\n')[0] ?? '';
  return /^.*?[.?!](?=\s)/.exec(line)?.[0] ?? line;
}

/** 단계마다 기다리는 결정의 수. */
export function countByStage(list: readonly Decision[]): ReadonlyMap<Stage, number> {
  const out = new Map<Stage, number>();
  for (const { stage } of list) {
    out.set(stage, (out.get(stage) ?? 0) + 1);
  }
  return out;
}

/** 이 결정 다음에 볼 결정. 마지막이면 처음으로 돌아가고, 다른 것이 없으면 null. */
export function nextDecision(list: readonly Decision[], key: string): Decision | null {
  const open = list.filter((x) => x.key !== null);
  const at = open.findIndex((x) => x.key === key);
  const next = open[(at + 1) % open.length];
  return next === undefined || next.key === key ? null : next;
}

/** 0.37.0 앞의 방향 점검은 결정을 짧은 질문으로 나누지 않았다. 그 제안의 수를 세어 다시 점검하도록 안내한다. */
export function oldProposals(v: Pick<ClaimCheckView, 'items' | 'checkedAt'>): number {
  const old = v.checkedAt !== null && v.items.every((i) => i.name === null);
  return old ? v.items.filter((i) => (i.assessment?.proposal ?? null) !== null).length : 0;
}

/** 아직 정하지 않은 질문이 걸린 주장. */
export function claimsToDecide(decisions: readonly Decision[]): ReadonlySet<string> {
  return new Set(
    decisions.flatMap(({ source }) => (source === null ? [] : source.type === 'ask' ? source.ask.claims : source.approval.claims)),
  );
}
