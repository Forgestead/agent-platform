import { LECTURE_JOB_SCREENS, projectIdOf, type ProjectScreen, type ScreenRoute } from '@api/screens.ts';
import { STAGE_LABELS, type StageName } from '@api/stage-data.ts';
import type { JobView } from '@api/types.ts';

/**
 * 작업이 끝났을 때의 알림(토스트) 계산. 다른 화면을 보는 동안 끝난 작업을 놓치지 않게 한다:
 * 끝난 작업의 화면을 지금 보고 있으면 알리지 않고(화면이 스스로 바뀐다), 탭이 가려져 있으면 쥐었다가 보일 때 알린다.
 */

const STAGE_SCREEN: Readonly<Record<StageName, ProjectScreen>> = { PLAN: 'plan', SCRIPT: 'script', SCENES: 'scenes' };
const ERROR_MAX_CHARS = 120;
const MATERIAL_PREFIX = '자료 분석: ';

/** 끝난 작업 하나의 알림. */
export interface JobDone {
  readonly jobId: number;
  readonly projectId: number;
  /** 결과를 보는 화면. */
  readonly screen: ProjectScreen;
  readonly text: string;
  /** 토스트 종류: 새 판과 분석 끝은 ok, 실패는 err, 질문만 남긴 것은 ''. */
  readonly kind: 'ok' | 'err' | '';
  /** 채팅의 답이면 true: 화면이 아니라 채팅 패널에서 본다. */
  readonly chat?: true;
  /** 프로젝트에 속하지 않아 보드에서 보는 작업(주제 후보 추천)이면 true. */
  readonly board?: true;
}

/** 끝난 작업의 알림. 알릴 것이 아니면 null(아직 도는 작업, 사람이 중단한 작업). */
export function jobDone(job: JobView): JobDone | null {
  if (job.status !== 'DONE' && job.status !== 'FAILED') {
    return null;
  }
  if (job.kind === 'CHAT') {
    const failed = job.status === 'FAILED';
    const text = failed ? '채팅이 답하지 못했습니다.' : '채팅에 답이 왔습니다.';
    return { jobId: job.id, projectId: job.projectId, screen: 'materials', kind: failed ? 'err' : 'ok', text, chat: true };
  }
  const screen = job.stage === null ? (LECTURE_JOB_SCREENS[job.kind] ?? 'materials') : STAGE_SCREEN[job.stage];
  const base = { jobId: job.id, projectId: job.projectId, screen, ...(job.kind === 'IDEAS' ? { board: true as const } : {}) };
  if (job.status === 'FAILED') {
    const error = (job.error ?? '').replace(/\s+/g, ' ').trim();
    const why =
      error === '' ? '.' : `: ${[...error].length > ERROR_MAX_CHARS ? `${[...error].slice(0, ERROR_MAX_CHARS).join('')}…` : error}`;
    return { ...base, kind: 'err', text: `${job.title} 작업이 실패했습니다${why}` };
  }
  if (job.kind === 'IDEAS') {
    return { ...base, kind: 'ok', text: `주제 후보 ${(job.result as { ideas: number }).ideas}개를 추가했습니다.` };
  }
  if (job.kind === 'CHECK' || job.kind === 'REVIEW') {
    const found = (job.result as { findings?: unknown } | null)?.findings;
    // 그사이 내용이 바뀌어 그만둔 검증은 알리지 않는다
    return typeof found === 'number'
      ? { ...base, kind: found === 0 ? 'ok' : '', text: `${job.title}: ${found === 0 ? '지적 없음' : `지적 ${found}개`}` }
      : null;
  }
  if (job.stage === null) {
    const file = job.title.startsWith(MATERIAL_PREFIX) ? job.title.slice(MATERIAL_PREFIX.length) : null;
    return { ...base, kind: 'ok', text: file === null ? `${job.title} 작업이 끝났습니다.` : `자료 분석이 끝났습니다: ${file}` };
  }
  const label = STAGE_LABELS[job.stage];
  const result = (typeof job.result === 'object' && job.result !== null ? job.result : {}) as {
    saved?: unknown;
    version?: unknown;
    questions?: unknown;
  };
  if (result.saved === true && typeof result.version === 'number') {
    return { ...base, kind: 'ok', text: `${label} 새 버전(v${result.version})을 만들었습니다.` };
  }
  if (result.saved === false && typeof result.questions === 'number' && result.questions > 0) {
    return { ...base, kind: '', text: `${label} 작업이 새 버전 없이 「확인할 것」 ${result.questions}개를 남겼습니다.` };
  }
  return { ...base, kind: 'ok', text: `${job.title} 작업이 끝났습니다.` };
}

/** 지금 보는 화면이 그 알림의 화면인가(같은 프로젝트의 같은 화면). */
export function isOnScreen(route: ScreenRoute, done: Pick<JobDone, 'projectId' | 'screen' | 'board'>): boolean {
  if (done.board === true) {
    return route.screen === 'board';
  }
  return projectIdOf(route) === done.projectId && route.screen === done.screen;
}

/**
 * 작업 상태 이벤트를 보고 「방금 끝남」을 한 번씩만 골라낸다. 줄에 있거나 도는 것으로 본 작업을 기억해 두었다가,
 * 실시간 연결이 끊겼다 붙으면 그 작업들(`watching`)을 다시 읽어 끊긴 동안 끝난 것을 알린다.
 */
export class JobWatch {
  readonly #active = new Set<number>();
  readonly #done = new Set<number>();

  /** 작업 상태 하나(실시간 이벤트나 다시 읽은 것). 알릴 끝남이면 그 알림, 아니면 null. 같은 작업은 한 번만 알린다. */
  see(job: JobView): JobDone | null {
    if (job.status === 'QUEUED' || job.status === 'RUNNING') {
      this.#active.add(job.id);
      return null;
    }
    this.#active.delete(job.id);
    if (this.#done.has(job.id)) {
      return null;
    }
    this.#done.add(job.id);
    return jobDone(job);
  }

  /** 아직 끝난 것을 보지 못한 작업 id(다시 붙었을 때 다시 읽을 것). */
  watching(): number[] {
    return [...this.#active];
  }
}
