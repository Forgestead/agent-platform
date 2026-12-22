/**
 * 「플랫폼 관리」 창의 응답 모양. 서버(`maintain/service.ts`, `http/maintain-routes.ts`)와 제품 화면이 함께 쓴다.
 * 시각은 밀리초다. dev-agent 는 자기 모양(`server/src/api/maintain.ts`)을 쓴다.
 */

/** 화면이 고를 수 있는 모델(비우면 제품 설정의 모델). */
export const MAINTAIN_MODELS: readonly string[] = ['fable', 'opus', 'sonnet', 'haiku'];
/** 요청 글의 최대 글자 수. */
export const MAINTAIN_MAX_QUESTION = 8000;

export type MaintainState = 'NEW' | 'RUNNING' | 'DONE' | 'FAILED' | 'ABORTED';

/** 대화 목록의 한 줄. */
export interface MaintainThreadRow {
  /** 대화 id(첫 요청의 id). */
  readonly id: number;
  readonly turns: number;
  /** 첫 요청의 글. */
  readonly title: string;
  /** 마지막 요청의 상태. */
  readonly state: MaintainState;
  readonly updatedAt: number;
}

/** `GET /api/maintain`: 버튼과 창의 기본 정보. 쓸 수 없는 설치면 `enabled: false` 와 이유만. */
export type MaintainOverview =
  | { readonly enabled: false; readonly reason: string }
  | {
      readonly enabled: true;
      /** 처리 중인 대화. */
      readonly runningThread: number | null;
      readonly threads: readonly MaintainThreadRow[];
      /** 모델을 고르지 않았을 때 쓰는 모델. null 이면 Claude Code 기본. */
      readonly defaultModel: string | null;
      /** 소스 저장소 경로. */
      readonly repo: string;
      /** 사용량 한도로 멈춰 있으면 풀리는 시각. */
      readonly limitedUntil: number | null;
    };

/** 요청 하나와 답. */
export interface MaintainTurnView {
  readonly id: number;
  readonly threadId: number;
  readonly question: string;
  readonly answer: string | null;
  readonly state: MaintainState;
  readonly model: string | null;
  readonly error: string | null;
  readonly turns: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly elapsedMs: number;
  readonly createdAt: number;
  readonly startedAt: number | null;
  readonly finishedAt: number | null;
}

/** 활동 한 줄(도구 호출, 글, 오류). DB 에 남기지 않는다. */
export interface MaintainActivity {
  /** 서버를 띄운 뒤 1부터 늘어나는 번호. */
  readonly seq: number;
  readonly turnId: number;
  readonly at: number;
  readonly kind: 'TOOL' | 'TOOL_RESULT' | 'TEXT' | 'ERROR' | 'INFO';
  readonly message: string;
}

/** `GET /api/maintain/threads/{id}`: 요청 전부(오래된 순)와 마지막 요청의 활동. */
export interface MaintainThread {
  readonly threadId: number;
  readonly turns: readonly MaintainTurnView[];
  readonly activity: readonly MaintainActivity[];
}

/**
 * 띄운 뒤 바뀐 프로그램을 반영하는 방법. `none` 은 바뀌지 않음, `button` 은 감시자가 있어 화면의 「재시작 적용」이 됨,
 * `manual` 은 감시자가 없어 사람이 끄고 다시 띄워야 함.
 */
export type RestartNeed = 'none' | 'button' | 'manual';

/** `GET /api/maintain/status`: 저장소 상태. 읽지 못했으면 `error` 가 있다. */
export type MaintainStatus =
  | { readonly enabled: false; readonly reason: string }
  | {
      readonly enabled: true;
      readonly busy: boolean;
      readonly restart: RestartNeed;
      readonly error: string | null;
      readonly branch: string;
      readonly upstream: string | null;
      readonly ahead: number;
      readonly behind: number;
      /** 바뀐 파일 수. */
      readonly dirty: number;
      /** 바뀐 파일(앞 30개). */
      readonly files: readonly string[];
      /** 마지막 커밋 `해시 제목`. */
      readonly head: string;
      /** 올리지 않은 커밋(앞 20개). */
      readonly unpushed: readonly string[];
      /** 「푸시」로 올릴 것이 있는가. */
      readonly canPush: boolean;
    };

/** `POST /api/maintain` 의 본문. `threadId` 가 있으면 그 대화에 이어 붙인다. */
export interface MaintainSubmitBody {
  readonly question: string;
  readonly threadId?: number | null;
  readonly model?: string | null;
}

/** 버튼의 결과(중단, 푸시, 재시작, 종료). 받지 않았으면 `ok: false` 와 이유. */
export interface ActionResult {
  readonly ok: boolean;
  readonly result: string;
}

/** 실시간 알림에 실어 보내는 변경. 제품이 자기 SSE 메시지로 감싼다. */
export type MaintainChange =
  { readonly kind: 'turn'; readonly turn: MaintainTurnView } | { readonly kind: 'activity'; readonly activity: MaintainActivity };

/* ---------- 화면이 함께 쓰는 순수 함수 ---------- */

/** 화면에 두는 활동 줄 수. */
const MAX_SHOWN_ACTIVITY = 300;

/** 아직 끝나지 않은 요청인가. */
export function isLiveTurn(turn: MaintainTurnView | undefined): boolean {
  return turn !== undefined && (turn.state === 'NEW' || turn.state === 'RUNNING');
}

/**
 * 실시간 변경을 열어 둔 대화에 반영한다. 다른 대화의 것이면 그대로 돌려준다. 대화를 읽는 사이 온 알림과 겹쳐도 되게 활동은
 * `seq` 로, 요청은 id 로 맞춘다.
 */
export function applyMaintainChange(thread: MaintainThread, change: MaintainChange): MaintainThread {
  if (change.kind === 'turn') {
    const { turn } = change;
    if (turn.threadId !== thread.threadId) {
      return thread;
    }
    if (thread.turns.some((t) => t.id === turn.id)) {
      return { ...thread, turns: thread.turns.map((t) => (t.id === turn.id ? turn : t)) };
    }
    // 새 요청: 활동은 마지막 요청의 것만 둔다
    return { ...thread, turns: [...thread.turns, turn], activity: thread.activity.filter((a) => a.turnId === turn.id) };
  }
  const { activity } = change;
  if (activity.turnId !== thread.turns.at(-1)?.id || thread.activity.some((a) => a.seq === activity.seq)) {
    return thread;
  }
  return { ...thread, activity: [...thread.activity, activity].slice(-MAX_SHOWN_ACTIVITY) };
}

type EnabledStatus = Extract<MaintainStatus, { enabled: true }>;

/** 상태 줄의 글(브랜치 이름 뒤). */
export function repoSummary(s: EnabledStatus): string {
  const parts = [
    s.dirty > 0 ? `변경 ${s.dirty}개` : '',
    s.ahead > 0 ? `올리지 않은 커밋 ${s.ahead}건` : '',
    s.behind > 0 ? `원격보다 ${s.behind}건 뒤` : '',
    s.dirty === 0 && s.ahead === 0 ? '변경 없음' : '',
  ];
  return parts.filter((p) => p !== '').join(' · ');
}

/** 상태 줄에 손을 올리면 보이는 글: 최근 커밋, 올리지 않은 커밋, 바뀐 파일. */
export function repoDetail(s: EnabledStatus): string {
  const block = (title: string, lines: readonly string[]) => (lines.length === 0 ? [] : ['', title, ...lines]);
  return [
    s.head === '' ? '' : `최근 커밋: ${s.head}`,
    ...block('올리지 않은 커밋', s.unpushed),
    ...block('바뀐 파일', s.dirty > s.files.length ? [...s.files, '…'] : s.files),
  ]
    .join('\n')
    .trim();
}
