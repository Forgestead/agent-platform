import type { RunResult } from '../agent/coding-agent.ts';
import type { IssueConfig } from '../config/issue.ts';
import type { IssueAgentDeps } from './agent-deps.ts';
import { MergeGateRun } from './merge-gate-run.ts';
import type { WaitTarget } from './notifier.ts';
import { PrCheck } from './pr-check.ts';
import { PrFix } from './pr-fix.ts';
import { PrFixAgent } from './pr-fix-agent.ts';
import { PrJudge } from './pr-judge.ts';
import { PrMerge } from './pr-merge.ts';
import { PrPolicy } from './pr-policy.ts';
import { PrReviewAgent } from './pr-review-agent.ts';
import { PrReviewRun } from './pr-review-run.ts';
import { PrSync } from './pr-sync.ts';
import { PrWait } from './pr-wait.ts';
import type { IssueSession } from './session.ts';
import type { WorkQueue } from './work-queue.ts';

/**
 * PR 단계 부품이 부르는 서비스(`IssueAgentService`)의 일. 상태 전이·칸 고르기·작업트리 정리·대기 알림처럼 PR 단계 밖에서도 쓰는 것이다.
 * 서비스가 자기 비공개 메서드를 감싸 넘긴다.
 */
export interface PrHost {
  /** 상태 전이(이벤트 기록). 상태 전이는 반드시 이것을 거친다. */
  transition(s: IssueSession, state: string): void;
  startNextIfIdle(): void;
  cleanup(s: Pick<IssueSession, 'projectPath' | 'issueNumber'>): Promise<void>;
  notifyWait(s: IssueSession, text: string, extra?: Pick<WaitTarget, 'sha' | 'base' | 'blocked'>): void;
  waitGeneration(id: number): number;
  dashboardUrl(s: IssueSession): string;
  agentName(): string;
  /** PR 뒤 자동화가 지금 적용되는가(설정 + `ISSUE_CREATE_PR`). */
  prAutomationOn(): boolean;
  handleReply(
    id: number,
    reply: string,
    expectedState: string | null,
    expectedGeneration: number,
    note: string | null,
    feedback?: boolean,
    mergeSha?: string | null,
  ): Promise<void>;
  runAgent(
    s: IssueSession,
    label: string,
    resume: boolean,
    tools: readonly string[],
    prompt: string,
    fixStage: boolean,
  ): Promise<RunResult>;
  abort(id: number, reason: string): Promise<void>;
  /** 사용자가 작업 중에 보낸 말 가운데 아직 전하지 못한 것이 있는가 — 있으면 자동 병합하지 않는다. */
  hasUnreadMessage(id: number): boolean;
  /** 지금 Claude 를 쓰는 작업을 새로 시작할 수 있는가(빈 칸이 있고 사용량 한도가 아니다) — 충돌 해결을 칸 고르기 밖에서 집을 때 본다. */
  canStartAgent(): boolean;
}

/** PR 단계 부품을 만드는 데 드는 것. */
export interface PrContextInit {
  readonly deps: IssueAgentDeps;
  readonly queue: WorkQueue;
  readonly now: () => number;
  readonly newId: () => string;
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly host: PrHost;
}

/**
 * PR 단계(CI_WAIT 부터 병합까지)의 부품 묶음과 그들이 함께 쓰는 메모리 상태. 서비스가 하나 만들고, 부품은 이것을 거쳐 서로를 부른다.
 * 상태는 메모리에만 둔다(다시 띄우면 비워진다).
 */
export class PrContext {
  readonly d: IssueAgentDeps;
  readonly config: IssueConfig;
  readonly queue: WorkQueue;
  readonly now: () => number;
  readonly newId: () => string;
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly host: PrHost;

  /** 중단을 요청받은 세션(요청하는 쪽이 표시하고, 작업하는 쪽이 에이전트의 실패를 중단으로 읽는다). 서비스의 앞 단계도 함께 쓴다. */
  readonly abortRequested = new Set<number>();
  /** 지금 도는 PR 리뷰 세션(PR_REVIEWING)의 id. 중단·GitHub 쪽 끝맺음·남의 커밋이 이것을 끝낸다(수정 세션과 다른 새 세션이다). */
  readonly reviewSessions = new Map<number, string>();
  /** 자동 병합 관문이 UNKNOWN 을 다시 읽으려고 기다리는 세션 → 그 기다림을 끊는 신호. 중단·끝맺음·남의 커밋이 끊는다(`killReview`). */
  readonly gateWaits = new Map<number, AbortController>();
  /** PR 확인이 도는 세션(겹치지 않게). */
  readonly checking = new Set<number>();
  /** 세션별 마지막 PR 확인 시각(MERGE_WAIT 는 10분마다). */
  readonly lastPrCheck = new Map<number, number>();
  /** 세션별 마지막 PR 상태 읽기 오류 글(같은 오류를 활동 로그에 되풀이하지 않게). */
  readonly lastReadError = new Map<number, string>();
  /** 세션별 마지막 판정 오류 글(같은 까닭). 판정이 한 번 끝나면 지운다. */
  readonly lastJudgeError = new Map<number, string>();
  /** PR 상태 읽기가 실패하기 시작한 시각(세션 id → ms). 읽히면 지운다 — CI 상한 넘게 이어지면 사람에게 알린다. */
  readonly readFailingSince = new Map<number, number>();
  /** 읽기 실패를 이미 사람에게 알린 세션 — 실패가 이어지는 동안 한 번만. 읽히면 지운다. */
  readonly readFailTold = new Set<number>();
  /** 체크만 읽지 못하는 응답을 처음 본 시각(세션 id → 그 head 와 ms). head 가 바뀌거나 읽히면 새로 잰다. */
  readonly checksUnreadableSince = new Map<number, { readonly head: string | null; readonly since: number }>();
  /**
   * CI 는 통과했는데 GitHub 이 병합 가능 상태를 아직 계산 중(UNKNOWN)인 것을 처음 본 시각(세션 id -> 그 head 와 ms, 3.9.2).
   * 그동안은 리뷰·병합 대기로 넘기지 않고 기다린다 — 충돌(DIRTY)을 리뷰 뒤 관문에서야 잡아 리뷰 한 번을 버리지 않게.
   */
  readonly mergeStateUnknownSince = new Map<number, { readonly head: string | null; readonly since: number }>();
  /** CI 유무 확인이 마지막으로 실패한 까닭(세션 id → 글) — 같은 오류를 확인마다 남기지 않게. 성공하면 지운다. */
  readonly lastPresenceError = new Map<number, string>();
  /**
   * 병합 대기(까닭이 CI 에서 나온 것이 아닌 세션)에서 통과였던 CI 가 다시 돌기 시작한 head(세션 id → head). 그 뒤 실패로 끝나면
   * 통과 → 실패로 뒤집힌 것으로 보고 다시 알린다(`mergeWaitCi` 의 `alert`). 다시 띄우면 그 한 번은 조용히 지나간다.
   */
  readonly rerunAfterPass = new Map<number, string | null>();
  /** 마지막 병합 대기 묶음 재촉 시각(다시 띄우면 첫 주기에 한 번 보낼 수 있다). */
  lastDigestAt = 0;

  readonly check: PrCheck;
  readonly judge: PrJudge;
  readonly policy: PrPolicy;
  readonly wait: PrWait;
  readonly merge: PrMerge;
  readonly review: PrReviewRun;
  readonly reviewAgent: PrReviewAgent;
  readonly gate: MergeGateRun;
  readonly fix: PrFix;
  readonly fixAgent: PrFixAgent;
  readonly sync: PrSync;

  constructor(init: PrContextInit) {
    this.d = init.deps;
    this.config = init.deps.config;
    this.queue = init.queue;
    this.now = init.now;
    this.newId = init.newId;
    this.sleep = init.sleep;
    this.host = init.host;
    this.check = new PrCheck(this);
    this.judge = new PrJudge(this);
    this.policy = new PrPolicy(this);
    this.wait = new PrWait(this);
    this.merge = new PrMerge(this);
    this.review = new PrReviewRun(this);
    this.reviewAgent = new PrReviewAgent(this);
    this.gate = new MergeGateRun(this);
    this.fix = new PrFix(this);
    this.fixAgent = new PrFixAgent(this);
    this.sync = new PrSync(this);
  }
}
