import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { RunningProgram } from '@forgestead/agent-core/platform/running-build.ts';

import type { CodingAgent } from '../agent/coding-agent.ts';
import type { MaintainStatus } from '../api/maintain.ts';
import type { MaintainConfig } from '../config/maintain.ts';
import type { IssueEventBus } from '../issue/event-bus.ts';
import { WorkQueue } from '../issue/work-queue.ts';
import type { Notifications } from '../notify/notifications.ts';
import type { AgentModels } from '../setting/agent-settings.ts';
import { type GitFn, locateRepo, runGit } from './commands.ts';
import { MODELS } from './maintain.ts';
import { devProgram } from './program.ts';
import { MaintainRepo } from './repo.ts';
import type { MaintainStore } from './store.ts';
import { MaintainTurns } from './turns.ts';

/** 저장소 상태(캐시하는 부분 — `status()` 가 활성 여부·작업 중 여부를 덧붙인다). */
export type RepoStatus = Omit<Extract<MaintainStatus, { enabled: true }>, 'enabled' | 'busy'>;

export interface MaintainServiceDeps {
  readonly config: MaintainConfig;
  /** 홈(실행한 폴더). `MAINTAIN_REPO_DIR` 가 비면 여기와 그 위 폴더에서 소스 저장소를 찾는다. */
  readonly home: string;
  /** 화면 포트(프롬프트의 로컬 API 주소). */
  readonly port: number;
  readonly store: MaintainStore;
  readonly agent: Pick<CodingAgent, 'run' | 'kill' | 'runInfo'>;
  readonly events: IssueEventBus;
  readonly notifications: Pick<Notifications, 'add'>;
  readonly models: () => AgentModels;
  readonly usage: { isLimited(): boolean; limitUntilText(): string | null };
  readonly git?: GitFn;
  readonly newId?: () => string;
  readonly now?: () => number;
  /**
   * 지금 도는 프로그램(「재시작 적용」 판정). `main.ts` 가 프로세스 시작 직후(다른 초기화 전) 만들어 넘긴다 —
   * 실행 파일 방식은 만들 때 파일 id 를 잡아 비교하므로, 늦게 만들면 그 사이 바꿔 넣은 새 파일이 기준이 된다.
   * 없으면 서비스를 만들 때 만든다(시험·스모크).
   */
  readonly program?: RunningProgram;
  /** 종료 코드 10 으로 끝나면 다시 띄워 주는 감시자가 있는가(없으면 「재시작」이 거부되니 버튼을 띄우지 않는다). */
  readonly supervised?: boolean;
  /**
   * 세션이 저장소 밖에서 쓰고 읽을 임시 파일 자리(절대 경로, 작업 디렉터리 아래 `maintain-tmp`). 세션의 파일 도구는 저장소와 이 자리
   * 안으로 묶인다(3.8.2). 없으면 저장소 밖에는 쓰지 못한다.
   */
  readonly scratchDir?: string | null;
}

/** 플랫폼 관리 서비스의 부품이 함께 쓰는 의존과 메모리 상태. */
export class MaintainContext {
  readonly d: MaintainServiceDeps;
  /** 프로세스 시작 때 잡은 이 프로그램(「재시작 적용」 판정). */
  readonly program: RunningProgram;
  readonly repo: string | null;
  readonly reason: string | null;
  readonly queue = new WorkQueue(1);
  readonly git: GitFn;
  readonly newId: () => string;
  readonly now: () => number;
  /** 이 프로세스가 접수해 돌리는(또는 줄 선) 차례. */
  runningId: number | null = null;
  readonly abortRequested = new Set<number>();
  pushing = false;
  statusCache: RepoStatus | null = null;
  statusAt = 0;

  readonly turns: MaintainTurns;
  readonly repository: MaintainRepo;

  constructor(deps: MaintainServiceDeps) {
    this.d = deps;
    const found = locateRepo(deps.config, deps.home);
    this.repo = found.repo;
    this.reason = found.reason;
    this.git = deps.git ?? runGit;
    this.newId = deps.newId ?? (() => crypto.randomUUID());
    this.now = deps.now ?? Date.now;
    // 프로그램은 한 번만 잡는다. status() 마다 새로 만들면 실행 파일 id 를 늘 자기 자신과 비교해
    // 바꿔 넣은 실행 파일을 영영 알아보지 못한다(3.7.1 까지의 결함)
    this.program = deps.program ?? devProgram();

    this.turns = new MaintainTurns(this);
    this.repository = new MaintainRepo(this);
  }

  get enabled(): boolean {
    return this.repo !== null;
  }

  /** 요청을 처리하는 중인가(재시작 판단용). */
  busy(): boolean {
    return this.runningId !== null;
  }

  /** 빈 값이면 설정의 기본 모델(없거나 고를 수 없는 값이면 null = 에이전트 설정의 「개발」 모델). */
  normalizeModel(model: string | null | undefined): string | null {
    const m = (model ?? '').trim().toLowerCase();
    if (m === '') {
      // 설정 값도 고를 수 있는 모델로만(대문자·오타가 화면의 선택지와 어긋나거나 엔진에서 대체 실행되지 않게)
      const configured = (this.d.config.model ?? '').trim().toLowerCase();
      return MODELS.includes(configured) ? configured : null;
    }
    if (!MODELS.includes(m)) {
      throw new InputError(`모델은 [${MODELS.join(', ')}] 중 하나여야 합니다: ${model}`);
    }
    return m;
  }
}
