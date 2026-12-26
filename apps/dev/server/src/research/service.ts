import type { ResearchOverview } from '../api/lists.ts';
import type { ResearchBranches, ResearchOptions, ResearchThread } from '../api/research.ts';
import type { ResearchJob } from './job.ts';
import type { SubmitInput } from './queue.ts';
import { ResearchContext, type ResearchServiceDeps } from './service-context.ts';

/**
 * 질의(리서치) 워크플로우: 「Batch job 목록 정리해줘」 같은 질문을 받아 대상 프로젝트의 읽기 전용 worktree 에서
 * 세션이 소스를 훑고 마크다운 문서로 답한다. 코드 수정·빌드 없음.
 *
 * - 저장소: `GitRunner.prepareReference` 의 detached worktree 를 쓰므로 이슈 세션과 간섭이 없다. 여러 프로젝트를 함께 볼 수 있다.
 * - 세션: 첫 질문은 새 세션, 후속 질문은 첫 질문의 세션을 이어 쓴다(이미 읽은 코드를 다시 읽지 않는다).
 * - 실행: 한 번에 하나(이슈의 작업 줄과 따로). 사용량 한도 동안은 대기열에 두고 풀리면 주기 작업이 다시 시작한다.
 * - 이벤트: 이슈의 이벤트 버스를 그대로 쓰되 세션 id 를 `EVENT_BASE` 만큼 띄운다(화면의 실시간 스트림을 함께 쓴다).
 *
 * 겹침: 질의 객체는 실행하는 쪽(`run`)만 고친다. 중단은 표시(`abortRequested`)만 남기고 실행이 다음 확인 지점에서 끝낸다 —
 * 대기열의 질의만 중단이 직접 닫는다(실행은 집자마자 `await` 없이 RUNNING 으로 바꾸므로 그 사이에 끼어들 수 없다).
 */
export class ResearchService {
  readonly #c: ResearchContext;

  constructor(deps: ResearchServiceDeps) {
    this.#c = new ResearchContext(deps);
  }

  /** 질의는 GitHub 연결(이슈 에이전트 설정)을 함께 쓴다 — 둘 다 켜져 있어야 한다. */
  get enabled(): boolean {
    return this.#c.enabled;
  }

  /** 질의를 실행 중인가(재시작해도 되는지 볼 때 쓴다). */
  busy(): boolean {
    return this.#c.runningId !== null;
  }

  /** 기동 정리: 실행 중이던 질의는 중간 상태를 알 수 없으므로 실패로 닫는다(후속 질문으로 같은 세션을 이어 갈 수는 있다). */
  start(): void {
    this.#c.queue.start();
  }

  /** 돌던 실행이 다 끝날 때까지 기다린다(테스트용). */
  async idle(): Promise<void> {
    await this.#c.pump;
  }

  /** 질문 접수. `parentId` 가 있으면 그 스레드의 후속 질문이다(첫 질문의 세션을 잇고, 프로젝트·모델·노력을 물려받는다). */
  submit(input: SubmitInput): Promise<ResearchJob> {
    return this.#c.queue.submit(input);
  }

  /** 브랜치 선택용: 프로젝트의 기본 브랜치와 브랜치 목록(최근 갱신 순). */
  branches(project: string | null | undefined, search: string | null | undefined): Promise<Extract<ResearchBranches, { project: string }>> {
    return this.#c.view.branches(project, search);
  }

  /** 대상 프로젝트 정리: 화면의 대상 프로젝트 중에서만, 경로 전체나 마지막 마디(batch)로 가리킬 수 있다. */
  normalizeProjects(wanted: readonly (string | null | undefined)[] | null | undefined, checkBranch: boolean): Promise<string[]> {
    return this.#c.view.normalizeProjects(wanted, checkBranch);
  }

  normalizeModel(model: string | null | undefined): string {
    return this.#c.queue.normalizeModel(model);
  }

  normalizeEffort(effort: string | null | undefined): string {
    return this.#c.queue.normalizeEffort(effort);
  }

  /** 대기열을 본다. */
  kick(): void {
    this.#c.queue.kick();
  }

  /** 주기 작업: 한도로 기다리는 대기열을 다시 본다(풀리면 자동으로 시작). */
  tick(): void {
    this.#c.queue.tick();
  }

  abort(id: number): string {
    return this.#c.queue.abort(id);
  }

  /** 화면이 올린 이미지를 임시 보관하고 이름을 돌려준다(접수 때 그 이름을 함께 보낸다). */
  stageAttachment(data: Uint8Array | null | undefined): string {
    return this.#c.view.stageAttachment(data);
  }

  attachmentFile(jobId: number, name: string): string | null {
    return this.#c.view.attachmentFile(jobId, name);
  }

  /** 첨부 이미지 정리: 스레드가 끝나고(진행 중인 항목 없음, 마지막 항목의 종료 기준) `RESEARCH_ATTACHMENT_KEEP_DAYS` 일이 지난 질의의 이미지 파일을 지운다. */
  sweepAttachments(): number {
    return this.#c.view.sweepAttachments();
  }

  overview(limit: number): ResearchOverview {
    return this.#c.view.overview(limit);
  }

  /** 스레드 상세: 첫 질문과 후속 항목 전부(결과 본문 포함) + 이벤트(모든 항목, id 순). */
  thread(anyId: number, afterEventId: number, limit: number): ResearchThread | null {
    return this.#c.view.thread(anyId, afterEventId, limit);
  }

  /** 이 저장소 하나를 조사한 그 형식의 마지막 질의. */
  last(kind: string, projectPath: string): ResearchJob | null {
    return this.#c.d.jobs.findLast(kind, projectPath);
  }

  find(id: number): ResearchJob | null {
    return this.#c.view.find(id);
  }

  options(): ResearchOptions {
    return this.#c.view.options();
  }
}
