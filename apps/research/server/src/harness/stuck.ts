import { type ApprovalOption, type GovernanceView, STOP_AFTER } from '../api/harness.ts';
import { ConflictError } from '../errors.ts';
import { stalled } from './loop-progress.ts';
import type { RoundStore } from './round-store.ts';
import type { HarnessStore } from './store.ts';

/** 진전이 없을 때의 선택지. 순서가 뜻을 갖는다({@link HOLD_CHOICE}). */
const STUCK_OPTIONS: readonly ApprovalOption[] = [
  { label: '다른 방법으로 계속', effect: '지금까지 해 본 방법은 빼고 새로운 방법을 찾아 이어 갑니다.' },
  { label: '주장이나 기준 다시 정하기', effect: '주장이나 판정 기준을 어떻게 바꿀지 제안을 받아 다시 결정합니다.' },
  { label: '이 주장은 멈추기', effect: '새 작업을 시작하지 않습니다. 현황에서 언제든 다시 시작할 수 있습니다.' },
];
const HOLD_CHOICE = 2;
/** 진전이 없어 멈춘 주장: 언제 묻고, 무엇을 고를 수 있고, 답하기 전과 멈춘 뒤에 새 작업을 어떻게 막는가. */
export class StuckClaims {
  readonly #store: HarnessStore;
  readonly #rounds: RoundStore;

  constructor(store: HarnessStore, rounds: RoundStore) {
    this.#store = store;
    this.#rounds = rounds;
  }

  /** 사람이 멈춘 주장을 다시 시작한다. */
  release(projectId: number, claim: string, at: Date): void {
    const row = this.#last(projectId, claim);
    if (row?.choice !== HOLD_CHOICE) {
      throw new ConflictError(`${claim}은 멈춘 주장이 아닙니다.`);
    }
    this.#store.updateApproval(row.id, { choice: 0, decidedAt: at });
  }

  #last(projectId: number, claim: string) {
    return this.#store.approvals(projectId, 500).find((a) => a.kind === 'stuck' && (a.claims ?? []).includes(claim));
  }

  /** 마지막 진전이나 사람의 결정 뒤로 진전 없이 돈 바퀴 수. */
  count(projectId: number, claim: string): number {
    const asked = this.#last(projectId, claim);
    return stalled(this.#rounds.list(projectId, 200), claim, asked?.decidedAt?.getTime() ?? 0);
  }

  /** 진전 없이 정해진 만큼 돈 주장마다 어떻게 할지 묻는다. */
  ask(projectId: number, claims: readonly string[], snap: GovernanceView): void {
    const s = this.#store;
    for (const claim of claims) {
      const n = this.count(projectId, claim);
      if (n < STOP_AFTER || this.#last(projectId, claim)?.state === 'PENDING') {
        continue;
      }
      const title = snap.charter.find((e) => e.id === claim)?.title ?? '';
      s.addApproval({
        projectId,
        taskId: null,
        kind: 'stuck',
        title: `${claim} ${title}: ${n}번 시도했지만 진전이 없습니다`,
        reason: '검증된 근거가 늘지 않았고 판정도 나지 않아 이 주장의 새 작업을 멈췄습니다. 어떻게 할지 선택해 주세요.',
        proposal: `지금까지 한 일:\n${this.attempts(projectId, claim).join('\n')}`,
        claims: [claim],
        options: [...STUCK_OPTIONS],
      });
    }
  }

  /** 마지막 진전 뒤로 그 주장에 한 작업과 결과. */
  attempts(projectId: number, claim: string): string[] {
    const n = this.count(projectId, claim);
    const mine = this.#rounds.list(projectId, 200).filter((r) => r.results?.[claim] === 'none');
    return mine
      .slice(0, n)
      .reverse()
      .flatMap((r) => r.taskIds.map((id) => this.#store.task(id)))
      .map((t) => {
        const why = (t.error ?? t.submission?.summary ?? '').replace(/\s+/g, ' ').slice(0, 200);
        return `- ${t.title}${why === '' ? '' : `: ${why}`}`;
      });
  }

  /** 새 작업을 맡길 수 없는 주장: 답을 기다리는 것과 사람이 멈춘 것. */
  blocked(projectId: number): { readonly asking: string[]; readonly held: string[] } {
    const seen = new Set<string>();
    const asking: string[] = [];
    const held: string[] = [];
    for (const a of this.#store.approvals(projectId, 500).filter((x) => x.kind === 'stuck')) {
      for (const claim of (a.claims ?? []).filter((id) => !seen.has(id))) {
        seen.add(claim);
        if (a.state === 'PENDING') {
          asking.push(claim);
        } else if (a.choice === HOLD_CHOICE) {
          held.push(claim);
        }
      }
    }
    return { asking, held };
  }

  /** 맡기려는 작업이 멈춘 주장에 걸렸으면 돌려줄 글. */
  blockedReason(projectId: number, claims: readonly string[]): string | null {
    const { asking, held } = this.blocked(projectId);
    const ask = claims.filter((id) => asking.includes(id));
    const hold = claims.filter((id) => held.includes(id));
    return ask.length > 0
      ? `${ask.join(', ')}은 진전이 없어 연구자의 결정을 기다립니다. 다른 주장의 일을 고르세요.`
      : hold.length > 0
        ? `${hold.join(', ')}은 연구자가 멈춘 주장입니다. 다른 주장의 일을 고르세요.`
        : null;
  }
}
