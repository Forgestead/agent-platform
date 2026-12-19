/**
 * dev 이슈 에이전트의 확인 대기(설계, 변경, 병합)를 폰에서 답하는 데 필요한 계산. 화면(`src/app/confirm.tsx`)은 이 결과만 그린다.
 * 응답 모양은 dev `server/src/api/agent.ts` 의 `AgentOverview`, `IssueSessionView` 에서 쓰는 칸만 적었다.
 */

export interface DevSession {
  readonly id: number;
  /** `owner/repo` */
  readonly projectPath: string;
  readonly issueNumber: number;
  readonly issueTitle: string | null;
  readonly state: string;
  readonly designText: string | null;
  readonly changeSummary: string | null;
  readonly prUrl: string | null;
  readonly headSha: string | null;
  readonly waitReason: string | null;
  readonly waiting: boolean;
}

export interface DevOverview {
  readonly enabled: boolean;
  /** 작업 중인 세션(답을 보낼 수 없다) */
  readonly busyIds: readonly number[];
  readonly sessions: readonly DevSession[];
}

/** 현황 주소. 확인 대기는 끝나지 않은 세션이라 최근 50개 안에 있다 */
export const OVERVIEW_PATH = '/api/agent/overview?limit=50';

export type ConfirmAction = 'proceed' | 'merge' | 'abort';

export interface ConfirmItem {
  readonly id: number;
  /** `repo#12` */
  readonly ref: string;
  readonly title: string;
  readonly stage: string;
  /** 설계안이나 변경 요약의 앞부분 */
  readonly summary: string | null;
  readonly actions: readonly ConfirmAction[];
  /** 작업 중이라 지금은 답을 받지 않는다 */
  readonly busy: boolean;
  readonly headSha: string | null;
}

export const ACTION_LABELS: Readonly<Record<ConfirmAction, string>> = {
  proceed: '진행',
  merge: '병합',
  abort: '중단',
};

const STAGES: Readonly<Record<string, string>> = {
  DESIGN_WAIT: '설계 확인',
  REVIEW_WAIT: '변경 확인',
  MERGE_WAIT: '병합 확인',
};

const SUMMARY_MAX = 600;
const SHA = /^[0-9a-f]{40}$/;

/** 확인 대기 세션을 화면 줄로. 병합은 화면이 보여 준 head(40자)가 있을 때만 버튼을 둔다. */
export function confirmItems(ov: DevOverview): ConfirmItem[] {
  const busy = new Set(ov.busyIds);
  return ov.sessions
    .filter((s) => s.waiting && s.state in STAGES)
    .map((s) => {
      const repo = s.projectPath.split('/').pop() ?? s.projectPath;
      const text = s.state === 'DESIGN_WAIT' ? s.designText : s.state === 'REVIEW_WAIT' ? s.changeSummary : s.waitReason;
      const head = s.headSha !== null && SHA.test(s.headSha) ? s.headSha : null;
      const actions: ConfirmAction[] = s.state === 'MERGE_WAIT' ? (head === null ? ['abort'] : ['merge', 'abort']) : ['proceed', 'abort'];
      return {
        id: s.id,
        ref: `${repo}#${s.issueNumber}`,
        title: s.issueTitle ?? '(제목 없음)',
        stage: STAGES[s.state]!,
        summary: clip(text),
        actions,
        busy: busy.has(s.id),
        headSha: head,
      };
    });
}

/** 버튼 하나가 보낼 요청. 진행과 중단은 자기방 답과 같은 길, 병합은 화면의 병합 버튼과 같은 길이다. */
export function actionRequest(
  item: ConfirmItem,
  action: ConfirmAction,
): { readonly path: string; readonly fields: Readonly<Record<string, string | number>> } {
  if (action === 'merge') {
    if (item.headSha === null) {
      throw new Error('병합할 커밋을 모릅니다. 새로 고친 뒤 다시 하세요.');
    }
    return { path: '/api/issues-merge', fields: { sessionId: item.id, sha: item.headSha } };
  }
  return { path: '/api/issues-reply', fields: { text: action === 'proceed' ? '진행' : '중단', sessionId: item.id } };
}

/** 생체 인증 창의 글 */
export function actionPrompt(item: ConfirmItem, action: ConfirmAction): string {
  return `${item.ref} ${item.stage}: ${ACTION_LABELS[action]}`;
}

/**
 * 응답을 읽는다. 답은 dev 의 글 「… 답변을 전달했습니다」가 있을 때만 받아들여진 것이다(dev 화면 계약 `replyDelivered`).
 * 병합은 `{ ok, result }` 다.
 */
export function actionOutcome(action: ConfirmAction, res: unknown): { readonly ok: boolean; readonly message: string } {
  const r = (typeof res === 'object' && res !== null ? res : {}) as { ok?: unknown; result?: unknown };
  const message = typeof r.result === 'string' && r.result.trim() !== '' ? r.result.trim() : '알 수 없는 응답입니다.';
  if (action === 'merge') {
    return { ok: r.ok === true, message };
  }
  return { ok: /전달했습니다/.test(message), message };
}

function clip(text: string | null): string | null {
  const t = text?.trim() ?? '';
  if (t === '') {
    return null;
  }
  return t.length > SUMMARY_MAX ? `${t.slice(0, SUMMARY_MAX)}…` : t;
}
