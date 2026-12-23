import type { MaintainOverview, MaintainStatus, MaintainThread } from '../api/maintain.ts';
import { eventId, isActive, type MaintainTurn, MODELS, turnView } from './maintain.ts';
import { MaintainContext, type MaintainServiceDeps } from './service-context.ts';

/**
 * 플랫폼 관리(자기 유지보수): 상단바 렌치 버튼의 채팅 창에서 받은 요청을, 이 플랫폼의 소스 저장소를 작업 디렉터리로 한 Claude 세션이
 * 처리한다 — 버그 확인·수정, 테스트·빌드, 커밋, 스킬 등록. Java `MaintainService` 를 옮긴 것이다(글은 TypeScript 백엔드에 맞게 고쳤다).
 * - 저장소: worktree 를 따로 두지 않고 소스 저장소에서 직접 고친다. 그래서 한 번에 한 요청만.
 * - 세션: 대화(스레드)마다 세션 하나, 이어지는 요청은 그 세션을 잇는다. 재시작 뒤에도 같은 세션으로 이어진다.
 * - 푸시는 세션이 하지 않는다(엔진이 `git push` 를 막는다): 사람이 커밋을 보고 창의 「푸시」 버튼({@link push})으로 올린다.
 * - 이벤트: 이슈 이벤트 버스를 쓰되 세션 id 공간을 20억 띄운다.
 * - 실행 파일만 받은 설치에는 소스 저장소가 없으므로 `MAINTAIN_REPO_DIR` 를 주지 않으면 꺼져 있고 버튼도 보이지 않는다.
 */
export class MaintainService {
  readonly #c: MaintainContext;

  constructor(deps: MaintainServiceDeps) {
    this.#c = new MaintainContext(deps);
  }

  get enabled(): boolean {
    return this.#c.enabled;
  }

  /** 요청을 처리하는 중인가(재시작 판단용). */
  busy(): boolean {
    return this.#c.busy();
  }

  /** 넣은 차례가 끝나기를 기다린다(테스트·종료용). */
  idle(): Promise<void> {
    return this.#c.queue.idle();
  }

  /** 기동 정리: 진행 중이던 요청을 실패로 닫는다(중간 상태를 알 수 없다). */
  start(): void {
    this.#c.turns.start();
  }

  /** 요청 접수. `threadId` 가 있으면 그 대화에 이어 붙인다(같은 세션). */
  submit(question: string | null | undefined, threadId: number | null, model: string | null | undefined): MaintainTurn {
    return this.#c.turns.submit(question, threadId, model);
  }

  /** 빈 값이면 설정의 기본 모델(없거나 고를 수 없는 값이면 null = 에이전트 설정의 「개발」 모델). */
  normalizeModel(model: string | null | undefined): string | null {
    return this.#c.normalizeModel(model);
  }

  /** 중단. 시작 전이면 바로 닫고, 실행 중이면 세션을 끊는다(그때까지 고친 내용은 저장소에 남는다). */
  abort(id: number): string {
    return this.#c.turns.abort(id);
  }

  /** 버튼·창의 기본 정보: 활성 여부, 실행 중인 요청, 대화 목록, 모델 선택지. 가볍다(git 호출 없음). */
  overview(limit: number): MaintainOverview {
    if (this.#c.repo === null) {
      return { enabled: false, reason: this.#c.reason ?? '' };
    }
    const { store, models, usage } = this.#c.d;
    const rid = this.#c.runningId;
    const rt = rid === null ? null : store.find(rid);
    const limited = usage.isLimited();
    return {
      enabled: true,
      runningId: rid,
      runningThread: rt === null ? null : rt.threadId,
      threads: store.threads(Math.max(1, Math.min(limit, 100))).map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() })),
      models: MODELS,
      defaultModel: this.#c.normalizeModel(null) ?? models().devModel,
      repo: this.#c.repo,
      limited,
      limitUntil: limited ? usage.limitUntilText() : null,
    };
  }

  /** 대화 상세: 차례 전부(답변 포함) + 마지막 차례의 활동 로그(`afterEventId` 이후). 없으면 null. */
  thread(threadId: number, afterEventId: number): MaintainThread | null {
    const { store, events, agent } = this.#c.d;
    const items = store.findThread(threadId);
    const last = items.at(-1);
    if (last === undefined) {
      return null;
    }
    const info = isActive(last) && last.claudeSessionId !== null ? agent.runInfo(last.claudeSessionId) : null;
    return {
      threadId,
      turns: items.map(turnView),
      liveId: last.id,
      events: events.events(eventId(last.id), afterEventId, 500),
      ...(info === null ? {} : { running: { model: info.model, effort: info.effort, startedAt: info.startedAt } }),
    };
  }

  /** 창 아래 상태 줄: 브랜치·변경 파일·올리지 않은 커밋. 창이 열려 있을 때만 불린다(3초 캐시). */
  status(): Promise<MaintainStatus> {
    return this.#c.repository.status();
  }

  /** 현재 브랜치의 커밋을 origin 으로 올린다(강제 푸시 없음). */
  push(): Promise<{ ok: boolean; result: string }> {
    return this.#c.repository.push();
  }
}
