/** 앱 API 로 읽는 세션, 리뷰, 이벤트. */
import { api, BASE } from './app.ts';
import { requests } from './fake-github.ts';
import { REPO, startedAt, STEP_TIMEOUT_MS } from './options.ts';

export interface SessionJson {
  id: number;
  issueNumber: number;
  state: string;
  claudeSessionId: string | null;
  designText: string | null;
  changeSummary: string | null;
  verifyResult: string | null;
  branchName: string | null;
  commitSha: string | null;
  prUrl: string | null;
  lastError: string | null;
  workType: string | null;
  prNumber: number | null;
  headSha: string | null;
  pushedShas: string;
  prAutomation: boolean;
  ciState: string | null;
  ciDetail: string | null;
  ciFixRounds: number;
  reviewFixRounds: number;
  waitReason: string | null;
  mergeKind: string | null;
  mergeSha: string | null;
  mergeGate: string | null;
  mergeAttemptKind: string | null;
}

/** 세션 상세의 PR 리뷰 한 회차(`api/agent.ts` 의 `PrReviewView` 중 보는 것만). */
export interface ReviewJson {
  round: number;
  headSha: string;
  engine: string;
  level: string;
  ranOk: boolean;
  why: string | null;
  verdict: string;
  findings: { file: string; severity: string; summary: string; scenario: string | null; inRange: boolean; disposition: string | null }[];
  raw: string | null;
}

export interface EventJson {
  id: number;
  kind: string;
  message: string | null;
  detail: string | null;
}

/** 지금 보고 있는 세션(실패 때 상태를 찍는다). */
let watching = 1;
export const watched = () => watching;

export async function session(id = 1): Promise<SessionJson | null> {
  return (await api('GET', `/api/agent/sessions/${id}?limit=1`)).session;
}

export async function reviewsOf(id: number): Promise<ReviewJson[]> {
  return (await api('GET', `/api/agent/sessions/${id}?limit=1`)).reviews;
}

/** 가짜 GitHub 가 받은 PR 코멘트 중 리뷰 코멘트의 본문. */
export function reviewComments(prNumber: number): string[] {
  return requests
    .filter((r) => r.method === 'POST' && r.path === `/repos/${REPO}/issues/${prNumber}/comments`)
    .map((r) => String(r.body?.body ?? ''))
    .filter((b) => b.includes('Dev Agent 리뷰'));
}

export async function events(id: number): Promise<EventJson[]> {
  return (await api('GET', `/api/agent/sessions/${id}?limit=2000`)).events;
}

/** 세션이 `states` 중 하나가 될 때까지 기다린다. 실패·중단으로 끝나면 바로 돌려준다. */
export async function waitFor(states: string[], id = 1, timeoutMs = STEP_TIMEOUT_MS): Promise<SessionJson> {
  watching = id;
  const until = Date.now() + timeoutMs;
  let last = '';
  for (;;) {
    const s = await session(id);
    if (s !== null && s.state !== last) {
      last = s.state;
      console.log(
        `    … ${s.state}${s.waitReason === null ? '' : ` (${s.waitReason})`}  [${Math.round((Date.now() - startedAt) / 1000)}s]`,
      );
    }
    if (s !== null && (states.includes(s.state) || s.state === 'FAILED' || s.state === 'ABORTED' || s.state === 'DONE')) {
      return s;
    }
    if (Date.now() > until) {
      throw new Error(`${states.join('·')} 을(를) 기다리다 시간 초과(지금 ${last})`);
    }
    await Bun.sleep(1000);
  }
}

/** 실시간 이벤트가 오는지도 함께 본다(재시작 전의 이벤트 버스에 붙어 있다 — 1)~3) 의 것으로 충분하다). */
export function openStream(): { count: () => number; stop: () => void } {
  let streamed = 0;
  const stream = new AbortController();
  void (async () => {
    try {
      const res = await fetch(`${BASE}/api/agent/stream`, { signal: stream.signal });
      const decoder = new TextDecoder();
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        streamed += decoder.decode(chunk).split('event: event').length - 1;
      }
    } catch {
      // 끝낼 때 끊는다
    }
  })();
  return { count: () => streamed, stop: () => stream.abort() };
}
