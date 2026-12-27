import { statSync } from 'node:fs';

import type { CodingAgent } from '../agent/coding-agent.ts';
import type { IssueConfig } from '../config/issue.ts';
import type { Alerts } from '../ops/alerts.ts';
import type { AgentModels } from '../setting/agent-settings.ts';
import type { IssueAutomation } from './automation.ts';
import type { DocLookup } from './doc-lookup.ts';
import type { IssueDocs } from './docs.ts';
import type { IssueEventBus } from './event-bus.ts';
import type { IssueGate } from './gate.ts';
import type { GitRunner } from './git-runner.ts';
import type { GitHubClient } from './github-client.ts';
import type { SessionMessageStore } from './message-store.ts';
import type { IssueNotifier } from './notifier.ts';
import type { IssueProjects } from './projects.ts';
import type { IssuePrompts } from './prompts.ts';
import type { IssueReferences } from './references.ts';
import type { PrReviewStore } from './review-store.ts';
import type { IssueSessionStore } from './session-store.ts';
import type { VerifyService } from './verify.ts';

export const DISABLED = '이슈 에이전트가 비활성 상태입니다. 설정 → GitHub 연결에서 활성화하세요.';

/** 검증(플랫폼 검사 + 리뷰어 프롬프트). */
export type IssueVerifier = Pick<VerifyService, 'enabled' | 'runChecks' | 'reviewerPrompt' | 'runCommand' | 'configuredCommand'>;

export interface IssueAgentDeps {
  readonly config: IssueConfig;
  /** 화면 주소에 쓰는 포트. */
  readonly port: number;
  readonly github: Pick<
    GitHubClient,
    | 'requiresTrustedAuthor'
    | 'openIssues'
    | 'recentOpenIssues'
    | 'issue'
    | 'createIssue'
    | 'issueNotes'
    | 'comment'
    | 'openPullRequest'
    | 'pullStatus'
    | 'requiredChecks'
    | 'disabledWorkflows'
    | 'jobLogTail'
    | 'mergePullRequest'
    | 'closeIssue'
    | 'deleteBranch'
    | 'mergeOptions'
  >;
  readonly git: Pick<
    GitRunner,
    | 'repoDir'
    | 'sessionDir'
    | 'prepare'
    | 'cleanup'
    | 'remoteBranchExists'
    | 'diffStat'
    | 'diff'
    | 'show'
    | 'hasChanges'
    | 'changedFiles'
    | 'commitAndPush'
    | 'branchName'
    | 'commitFollowUp'
    | 'pushFollowUp'
    | 'syncToRemote'
    | 'prepareFromBranch'
    | 'fetchBase'
    | 'headSha'
    | 'changedSince'
    | 'rangeDiff'
    | 'filesAt'
    | 'pathsAt'
    | 'mergeTreeConflicts'
    | 'checkTree'
    | 'mergeBase'
    | 'changedSinceNoRenames'
    | 'rangeStat'
    | 'patchId'
    | 'rangeShape'
    | 'mergeBaseInto'
    | 'mergeInProgress'
    | 'abortMerge'
    | 'conflictMarkers'
    | 'isAncestor'
  >;
  readonly agent: CodingAgent;
  readonly sessions: IssueSessionStore;
  /** PR 리뷰 기록(`pr_review`). */
  readonly reviews: PrReviewStore;
  /** 작업 중에 사용자가 보낸 말(`issue_message`). */
  readonly messages: SessionMessageStore;
  readonly events: IssueEventBus;
  readonly verifier: IssueVerifier;
  /** 검사 관문. 프로젝트 설정에서 켠 저장소는 `verifier.runChecks` 대신 이것으로 검사한다. */
  readonly gate: Pick<IssueGate, 'on' | 'runChecks' | 'tools' | 'forget'>;
  readonly refs: IssueReferences;
  readonly docs: IssueDocs;
  readonly lookup: Pick<DocLookup, 'on' | 'forRun' | 'forget'>;
  readonly projects: IssueProjects;
  readonly notifier: IssueNotifier;
  readonly prompts: IssuePrompts;
  readonly usage: { isLimited(): boolean; limitUntilText(): string | null };
  readonly models: () => AgentModels;
  readonly alerts: Alerts;
  /**
   * 설정 → 이슈 자동화: PR 전 두 확인의 자동 통과, PR 뒤 자동화와 그 상한, PR 리뷰 수준과 그 상한, 자동 병합 관문(3.7.0)의 모드·상한·
   * 위험 규칙·멈춘 저장소·정책 시각(판정할 때마다 읽는다).
   */
  readonly automation: Pick<
    IssueAutomation,
    | 'autoDesign'
    | 'autoReview'
    | 'prAutomation'
    | 'ciTimeoutMin'
    | 'ciFixMax'
    | 'deleteBranch'
    | 'reviewLevel'
    | 'reviewFixMax'
    | 'syncMax'
    | 'autoMerge'
    | 'mergeDailyCap'
    | 'maxDiffLines'
    | 'maxDiffFiles'
    | 'riskPatterns'
    | 'mergePausedRead'
    | 'pauseMerge'
    | 'policyAt'
  >;
  /**
   * 기다리기(자동 병합 관문이 `mergeStateStatus` UNKNOWN 을 10초 뒤 다시 읽을 때). 끊기면 조용히 끝난다(부르는 쪽이 상태를 다시 읽는다).
   * 주지 않으면 `platform/sleep.ts` 의 보통 타이머 — 시험은 가짜를 넣어 실제로 기다리지 않는다.
   */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /**
   * PR 리뷰의 맞춤 규칙 본문(스킬 단계 `review` 를 고른 스킬 — 조립이 `SkillService.reviewRules` 를 잇는다). 없으면 null(규칙 차례를 돌리지 않는다).
   * 주지 않으면 규칙 없음.
   */
  readonly reviewRules?: (dir: string) => Promise<string | null>;
  readonly now?: () => number;
  /** 에이전트 세션 id(UUID)를 만든다. */
  readonly newId?: () => string;
}

/**
 * `diffFor` 의 결과. `head`: 범위 diff 면 그 head 의 전체 SHA(받지 못했을 때도 그 SHA), 그 밖에는 null.
 * `missing`: PR 단계인데 지금 head 의 변경을 이 PC 에 받지 못했다(`diff` 는 null — 다른 커밋의 diff 로 대신하지 않는다).
 */
export interface SessionDiff {
  readonly diff: string | null;
  readonly head: string | null;
  readonly missing: boolean;
}

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
