import type { RunInfo } from '../agent/coding-agent.ts';
import type {
  CreateIssueResult,
  OpenIssueList,
  PrReviewView,
  SendMessageResult,
  SessionChat as SessionChatView,
  StartIssueResult,
} from '../api/agent.ts';
import type { ActionResult } from '../api/common.ts';
import { AgentContext } from './agent-context.ts';
import type { IssueAgentDeps, ReplyOutcome, SessionDiff } from './agent-deps.ts';
import type { IssueEventView } from './event-bus.ts';
import type { Issue } from './github-issues.ts';
import type { IssueProjects } from './projects.ts';
import type { IssueSession } from './session.ts';

/** 화면 「이슈 목록」의 한 줄·목록·시작 결과(화면과 함께 쓴다 — `api/agent.ts`). */
export type { OpenIssueItem, OpenIssueList, StartIssueResult } from '../api/agent.ts';

/** PR 확인 주기(1분 — 스케줄러가 쓴다). 설정으로 두지 않는다: GitHub 요청 수는 PR 단계 세션 수 × 1분. */
export const PR_CHECK_MS = 60_000;

/**
 * GitHub 이슈 수정 에이전트 — 상태 기계 + 사용자와의 주고받기.
 *
 * ```
 * 이슈 스캔(라벨) → NEW 큐 → [ANALYZING] 소스 준비 + 원인 분석·설계 → 알림 → DESIGN_WAIT
 *   ↳ 답변 「진행」 → [FIXING] 코드 수정 → [VERIFYING] 검사 + 독립 리뷰 → 변경 요약 알림 → REVIEW_WAIT
 *   ↳ 답변 「진행」 → [PUSHING] 컨벤션 브랜치 커밋·푸시 → 이슈 코멘트·Draft PR → DONE
 *   ↳ (PR 뒤 자동화) [PUSHING] → 일반 PR → [CI_WAIT] 1분 확인 ─(실패)→ [PR_FIXING] → 푸시 → CI_WAIT
 *                                              ├(통과)→ [PR_REVIEWING] 리뷰 ─(지적)→ [PR_FIXING] → 푸시 → CI_WAIT
 *                                              │                           └(통과·판정 없음)→ MERGE_WAIT
 *                                              └(사람 판단)→ MERGE_WAIT ─「병합」→ [MERGING] → DONE
 *   ↳ 그 외 답변 = 피드백 → 같은 에이전트 세션에 이어서 재설계·재수정
 *   ↳ 「중단」 → ABORTED (작업트리 정리)
 * ```
 *
 * 긴 작업(분석·수정·검증·푸시)은 작업 줄(`WorkQueue`)에서 돈다: 같은 세션은 순서대로, 다른 세션끼리는 `concurrency` 건까지.
 * CI_WAIT·MERGE_WAIT 는 그 칸을 차지하지 않는다(`holdsSlot`) — 사람·CI 를 기다리는 동안 다음 이슈가 돈다.
 * 사용자 확인은 자기 대화와 에이전트 화면에서만 받는다. **상태 전이는 반드시 `AgentContext.transition` 을 거친다**(이벤트 기록).
 *
 * 다른 흐름과 겹칠 수 있는 자리(선분석 ↔ 중단, 스캔 ↔ 수동 시작)는 DB 의 조건부 쓰기(`claimState`·`updateIf`)로 한쪽만 이긴다.
 * `await` 사이에 다른 작업이 끼어들 수 있으니, 기다린 뒤에는 세션을 다시 읽거나 조건부로 쓴다.
 *
 * 이 클래스는 바깥(화면, 메신저, 스케줄러)이 부르는 문이다. 일은 단계별 부품(`agent-*.ts`)이 하고, 부품이 함께 쓰는 상태는 `AgentContext` 에 있다.
 */
export class IssueAgentService {
  readonly #c: AgentContext;

  constructor(deps: IssueAgentDeps) {
    this.#c = new AgentContext(deps);
  }

  /** 기동 때 한 번: 작업 중이던 세션을 정리한다. */
  start(): Promise<void> {
    return this.#c.schedule.start();
  }

  enabled(): boolean {
    return this.#c.config.enabled;
  }

  /** 넣어 둔 작업이 모두 끝나기를 기다린다(테스트·종료용). */
  async idle(): Promise<void> {
    await this.#c.queue.idle();
    await this.#c.d.notifier.flush();
  }

  /** 라벨 이슈 스캔 → NEW 세션 등록 → 자리가 있으면 다음 건 시작. 돌려주는 값: 새로 큐에 넣은 건수. */
  scan(): Promise<number> {
    return this.#c.intake.scan();
  }

  /** 메신저 명령 라우터가 넘긴 글을 확인 답변으로 전달한다(화면 입력과 같은 `handleReply` 로 간다). */
  deliverReply(text: string | null): ReplyOutcome {
    return this.#c.reply.deliverReply(text);
  }

  /** 메신저 버튼용: 세션이 버튼을 만든 때의 대기 상태·세대 그대로면 null, 아니면 지금 상태(지난 버튼 안내용). */
  staleWaitState(sessionId: number, expectedState: string, expectedGeneration: number): string | null {
    return this.#c.reply.staleWaitState(sessionId, expectedState, expectedGeneration);
  }

  /** 메신저 버튼·답장 입력이 만든 답변을 그 세션·그 대기 세대에 전달한다(대상 지정이 필요 없다). */
  replyFromChoice(
    sessionId: number,
    expectedState: string,
    expectedGeneration: number,
    reply: string,
    mergeSha: string | null = null,
  ): string | null {
    return this.#c.reply.replyFromChoice(sessionId, expectedState, expectedGeneration, reply, mergeSha);
  }

  /** 메신저의 이슈 고르기: 대상 프로젝트의 열린 이슈 최근 `limit` 건. 대상 프로젝트가 아니면 빈 목록. 조회 실패는 예외. */
  openIssuesForPick(project: string, limit: number): Promise<Issue[]> {
    return this.#c.intake.openIssuesForPick(project, limit);
  }

  /** 확인 대기가 길어진 세션을 다시 알린다(주기적으로 불린다). */
  remindWaiting(): void {
    this.#c.command.remindWaiting();
  }

  /** 작업 중 대화: 어느 단계에서든 말을 받는다(`session-chat.ts`). */
  sendMessage(id: number, text: string | null): SendMessageResult {
    return this.#c.chat.send(id, text);
  }

  /** 대화 보기. 없는 세션이면 null. */
  chatOf(id: number): SessionChatView | null {
    return this.#c.chat.view(id);
  }

  /** 화면에서 넣는 답변 — 자기 대화의 글과 같게 처리한다(진행·중단·diff·피드백). */
  injectReply(text: string | null, sessionId: number | null = null, note: string | null = null): string {
    return this.#c.reply.injectReply(text, sessionId, note);
  }

  /** 에이전트 화면 「이슈 목록」: 대상 프로젝트(또는 내 저장소)의 열린 이슈(최근 갱신 순 50건)와 이슈마다의 세션 상태. 화면이 창을 열 때만 부른다(주기 호출 없음). */
  openIssueList(project: string | null): Promise<OpenIssueList> {
    return this.#c.intake.openIssueList(project);
  }

  /** 자세한 것은 `AgentIntake.startIssue` 에 있다. */
  startIssue(project: string | null, number: number): Promise<StartIssueResult> {
    return this.#c.intake.startIssue(project, number);
  }

  /** 화면에서 GitHub 이슈를 등록한다. */
  createIssue(project: string | null, title: string | null, description: string | null, start: boolean): Promise<CreateIssueResult> {
    return this.#c.intake.createIssue(project, title, description, start);
  }

  /** `이슈 <하위 명령>` 처리. 돌려주는 글은 부르는 쪽이 그대로 보낸다. */
  command(rest: string | null): Promise<string> {
    return this.#c.command.command(rest);
  }

  statusText(): string {
    return this.#c.command.statusText();
  }

  recent(limit: number): IssueSession[] {
    return this.#c.d.sessions.recent(limit);
  }

  /** 목록용(긴 본문 제외). */
  recentLight(limit: number): IssueSession[] {
    return this.#c.d.sessions.recentLight(limit);
  }

  /** 특정 세션 중단(화면). */
  abortSession(id: number): Promise<string> {
    return this.#c.abort.abortSession(id);
  }

  isBusy(): boolean {
    return this.#c.queue.anyBusy();
  }

  /** 지금 에이전트가 돌고 있는 세션의 실행 정보(모델·노력·단계·시작 시각). */
  runningInfo(): Map<number, RunInfo> {
    return this.#c.view.runningInfo();
  }

  /** 작업 중인 세션 id 들(화면이 그 세션의 답변 버튼을 잠근다). */
  busySessionIds(): number[] {
    return this.#c.queue.busyIds();
  }

  concurrency(): number {
    return this.#c.concurrency;
  }

  /** 활성 세션 전부(오래된 순). */
  activeSessions(): IssueSession[] {
    return this.#c.view.activeSessions();
  }

  /** 대표 활성 세션: 확인 대기 중인 것이 있으면 그중 첫 건, 없으면 첫 활성 건. */
  activeSession(): IssueSession | null {
    return this.#c.view.activeSession();
  }

  nextSession(): IssueSession | null {
    return this.#c.view.nextSession();
  }

  session(id: number): IssueSession | null {
    return this.#c.d.sessions.find(id);
  }

  events(sessionId: number, afterId: number, limit: number): IssueEventView[] {
    return this.#c.d.events.events(sessionId, afterId, limit);
  }

  event(id: number): IssueEventView | null {
    return this.#c.d.events.event(id);
  }

  /** 자세한 것은 `AgentView.diffFor` 에 있다. */
  diffFor(id: number, maxChars: number): Promise<SessionDiff> {
    return this.#c.view.diffFor(id, maxChars);
  }

  /** 칸을 차지하는 세션 id(화면 「작업 중 N/동시」 — CI_WAIT·MERGE_WAIT 제외). */
  slotIds(): number[] {
    return this.#c.view.slotIds();
  }

  /** 칸을 쥐지 않고 기다리는 PR 단계 세션 id(CI_WAIT·MERGE_WAIT — 화면 「PR 진행 M」). */
  prIds(): number[] {
    return this.#c.view.prIds();
  }

  /** PR 뒤 자동화가 지금 적용되는가(설정 + `ISSUE_CREATE_PR`). */
  prAutomationOn(): boolean {
    return this.#c.prAutomationOn();
  }

  /** 1분 주기: PR 단계 세션마다 GitHub 를 읽어 판정한다(`PrCheck.checkPrs`). */
  checkPrs(): void {
    this.#c.pr.check.checkPrs();
  }

  /** 화면의 「병합」 버튼(`PrWait.mergeFromPage`). */
  mergeFromPage(id: number, sha: string): ActionResult {
    return this.#c.pr.wait.mergeFromPage(id, sha);
  }

  /** 세션의 PR 리뷰 기록(최근 순, 최대 20) — 세션 상세 화면의 「리뷰」 절. */
  reviewsOf(id: number): PrReviewView[] {
    return this.#c.pr.review.reviewsOf(id);
  }

  get projects(): IssueProjects {
    return this.#c.d.projects;
  }
}
