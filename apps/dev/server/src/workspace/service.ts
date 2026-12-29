import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { WorkspaceOverview, WorkspaceThreadRow } from '../api/lists.ts';
import type { TurnDiffResult, WorkspaceBrowse, WorkspaceChecks } from '../api/workspace.ts';
import type { WorkspaceApprovals } from './approvals.ts';
import * as files from './files.ts';
import type { SaveInput } from './folders.ts';
import type { ThreadDetail } from './history.ts';
import { WorkspaceContext, type WorkspaceServiceDeps } from './service-context.ts';
import type { Workspace, WorkspaceTurn } from './workspace.ts';

export type { McpChoice, SkillChoice } from '../api/lists.ts';

/**
 * 작업 공간: 사용자가 등록한 폴더를 작업 디렉터리로 한 Claude 세션과 대화하며 일한다 — 파일 수정, 명령·실험 실행, 질문.
 * Java `WorkspaceService` 를 옮긴 것이다(글은 같다).
 * - 저장소: worktree 없이 등록한 폴더에서 직접 일한다. 같은 작업 공간은 한 번에 한 요청, 서로 다른 작업 공간은 `concurrency` 만큼 동시에.
 * - 세션: 대화(스레드)마다 세션 하나, 이어지는 요청은 그 세션을 잇는다.
 * - 권한: bypass(묻지 않고 실행) / ask(읽기·검색 밖의 도구는 실행 전에 화면에서 확인 — 엔진의 `decide` 콜백 → {@link WorkspaceApprovals}).
 * - 이벤트: 이슈 이벤트 버스를 쓰되 세션 id 공간을 30억 띄운다(`EVENT_BASE`).
 *
 * 겹침: DB 연산은 동기라 `await` 없는 구간은 끼어들 수 없다. 접수(`submit`)는 동기다. 비동기 구간 — 실행, 되돌리기(`revert`),
 * 폴더를 바꾼 저장·해제의 지점 지우기 — 에서 같은 작업 공간의 일이 겹치지 않게 「파일 작업 중」을 따로 기억한다.
 */
export class WorkspaceService {
  readonly #c: WorkspaceContext;

  constructor(deps: WorkspaceServiceDeps) {
    this.#c = new WorkspaceContext(deps);
  }

  get enabled(): boolean {
    return this.#c.enabled;
  }

  /** 접수했거나 돌고 있는 요청 수(재시작 판단용). */
  busy(): number {
    return this.#c.busy.size + this.#c.checks.running();
  }

  /** 넣은 차례가 모두 끝나기를 기다린다(테스트·종료용). */
  idle(): Promise<void> {
    return this.#c.queue.idle();
  }

  /** 기동 정리: 이 프로세스가 돌리지 않는 진행 중 차례(앞 실행이 남긴 것)를 실패로 닫는다. */
  start(): void {
    this.#c.turns.start();
  }

  /** 화면의 허용/거부. */
  decide(approvalId: number, allow: boolean, remember: boolean, message: string | null | undefined): boolean {
    return this.#c.d.approvals.decide(approvalId, allow, remember, message);
  }

  /** 폴더 한 단계(하위 폴더 이름만) + 바로 가기(기본 폴더·홈·바탕 화면·문서·다운로드·등록한 작업 공간의 상위 폴더). */
  browse(dir: string | null | undefined): WorkspaceBrowse {
    return this.#c.folders.browse(dir);
  }

  /** 등록(id 없음) 또는 수정. 실행 중인 작업 공간은 경로·권한·MCP 를 바꿀 수 없다. */
  save(id: number | null, input: SaveInput): Promise<Workspace> {
    return this.#c.folders.save(id, input);
  }

  /** 등록 해제: 대화 기록·활동 로그·되돌리기 지점만 지우고 폴더는 건드리지 않는다. */
  delete(id: number): Promise<string> {
    return this.#c.folders.delete(id);
  }

  /** 요청 접수. `threadId` 가 있으면 그 대화에 이어 붙인다(같은 세션). */
  submit(
    workspaceId: number,
    question: string | null | undefined,
    threadId: number | null,
    model: string | null,
    attachments: readonly string[] = [],
    issueSessionId: number | null = null,
  ): WorkspaceTurn {
    return this.#c.turns.submit(workspaceId, question, threadId, model, attachments, issueSessionId);
  }

  /** 요청에 붙일 이미지를 올려 두고 이름을 돌려준다. */
  stageAttachment(data: Uint8Array | null | undefined): string {
    return this.#c.images.stage(data);
  }

  attachmentFile(turnId: number, name: string): string | null {
    return this.#c.images.file(turnId, name);
  }

  /** 보관 기간이 지난 첨부 이미지를 지운다. */
  sweepAttachments(): number {
    return this.#c.images.sweep();
  }

  /** 빈 값이면 설정의 기본 모델(없으면 null = 에이전트 설정의 「개발」 모델). */
  normalizeModel(model: string | null | undefined): string | null {
    return this.#c.normalizeModel(model);
  }

  /** 그 차례가 바꾼 파일을 요청 전 상태로 되돌린다(그 차례가 남긴 상태 그대로인 파일만 — 이후에 또 바뀐 파일은 건너뛴다). */
  revert(turnId: number): Promise<string> {
    return this.#c.history.revert(turnId);
  }

  /** 그 차례에서 이 파일이 바뀐 내용(요청 전 → 요청 후). */
  turnDiff(turnId: number, path: string): Promise<TurnDiffResult> {
    return this.#c.history.turnDiff(turnId, path);
  }

  /** 폴더 전체의 파일 경로(화면의 「파일 찾기」용). */
  names(workspaceId: number): Promise<{ files: string[]; more: boolean }> {
    return this.#c.folders.names(workspaceId);
  }

  /** 중단. 대기 중이면 시작하지 않고, 실행 중이면 세션을 끊는다(그때까지 고친 내용은 폴더에 남는다). */
  abort(id: number): string {
    return this.#c.turns.abort(id);
  }

  /** 홈 화면용: 모든 작업 공간의 최근 대화. */
  recent(limit: number): WorkspaceThreadRow[] {
    return this.#c.history.recent(limit);
  }

  /** 이슈 세션에서 시작한 대화(작업 화면의 「기록」). */
  ofIssue(issueSessionId: number): WorkspaceThreadRow[] {
    return this.#c.history.ofIssue(issueSessionId);
  }

  /** 화면의 기본 정보: 작업 공간 목록(실행 중 여부·폴더 존재)과 모델·MCP·스킬 선택지. 가볍다(프로세스 호출 없음). */
  overview(): WorkspaceOverview {
    return this.#c.history.overview();
  }

  /** 작업 공간의 대화 목록. */
  threads(workspaceId: number, limit: number): WorkspaceThreadRow[] {
    return this.#c.history.threads(workspaceId, limit);
  }

  /** 대화 상세: 차례 전부(답변 포함) + 마지막 차례의 활동 로그(`afterEventId` 이후). */
  thread(threadId: number, afterEventId: number): ThreadDetail | null {
    return this.#c.history.thread(threadId, afterEventId);
  }

  /** 이 폴더에서 찾은 검사와 마지막 실행. */
  checks(workspaceId: number): Promise<WorkspaceChecks> {
    return this.#c.checks.view(workspaceId);
  }

  /** 고른 검사를 폴더에서 실행한다(끝나기를 기다리지 않는다). */
  startChecks(workspaceId: number, ids: readonly string[]): Promise<string> {
    return this.#c.checks.start(workspaceId, ids);
  }

  abortChecks(workspaceId: number): string {
    return this.#c.checks.abort(workspaceId);
  }

  /** 등록된 작업 공간의 폴더(없으면 {@link InputError}). */
  root(workspaceId: number): string {
    return this.#c.root(workspaceId);
  }

  tree(workspaceId: number, dir: string | null | undefined): files.ListResult {
    return this.#c.folders.tree(workspaceId, dir);
  }

  file(workspaceId: number, path: string | null | undefined, ifMtime: number): files.FileResult {
    return this.#c.folders.file(workspaceId, path, ifMtime);
  }

  diff(workspaceId: number, path: string | null | undefined): Promise<files.GitDiffResult> {
    return this.#c.folders.diff(workspaceId, path);
  }

  /** 그림 파일의 실제 경로(그림 형식이 아니거나 너무 크면 {@link InputError}). */
  image(workspaceId: number, path: string | null | undefined): string {
    return this.#c.folders.image(workspaceId, path);
  }
}
