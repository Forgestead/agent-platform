/**
 * 작업이 끝났을 때의 알림(토스트, 탭 제목 표시)과 위 막대의 「지금 도는 작업」 글. 모두 순수 계산이다(시험: test/job-notice.test.ts).
 * 긴 작업(분석, 실험)이 다른 탭을 보는 사이 끝나도 알 수 있게 한다.
 */
import { jobKindLabel } from '@api/research.ts';
import type { JobStatus, JobView } from '@api/views.ts';

import { stripKind } from './format.ts';
import { hrefOf, literatureTab } from './router.ts';

const FINAL: readonly JobStatus[] = ['DONE', 'FAILED', 'ABORTED'];
/** 실패 이유에서 알림에 싣는 글자 수(첫 줄의 앞). */
const REASON_CHARS = 100;

/**
 * 작업 상태를 따라가며 「도는 것을 본 작업이 끝난」 때를 가려낸다. 줄 선 채로 끝난 것(접수하자마자 중단)과 처음 보는 작업의
 * 끝 알림은 알리지 않는다. 화면을 열 때 이미 돌던 작업은 작업 줄 목록(`active`)으로 안다.
 *
 * 본 상태와 작업 줄 목록 중 하나라도 RUNNING 이면 돌던 것으로 본다. 연결이 끊긴 사이 QUEUED 에서 RUNNING 이 된 긴 작업은
 * 본 상태가 옛 QUEUED 로 남아 있어도, 다시 붙어 읽은 목록의 RUNNING 으로 끝을 알린다. 다시 붙으면 {@link sync} 로 맞춘다.
 */
export class JobWatch {
  readonly #seen = new Map<number, JobStatus>();

  /** `job` 알림 하나를 받는다. 돌다가 방금 끝났으면 true(한 번만). `active` 는 이 알림을 반영하기 전의 작업 줄이다. */
  ended(job: JobView, active: readonly JobView[]): boolean {
    const wasRunning = this.#seen.get(job.id) === 'RUNNING' || active.some((j) => j.id === job.id && j.status === 'RUNNING');
    if (!FINAL.includes(job.status)) {
      this.#seen.set(job.id, job.status);
      return false;
    }
    this.#seen.delete(job.id);
    return wasRunning;
  }

  /** 다시 붙은 뒤 읽은 작업 줄로 본 상태를 새로 맞춘다(끊긴 사이 끝난 작업의 옛 상태는 버린다). */
  sync(active: readonly JobView[]): void {
    this.#seen.clear();
    for (const j of active) {
      if (!FINAL.includes(j.status)) {
        this.#seen.set(j.id, j.status);
      }
    }
  }
}

/**
 * 탭이 가려진 사이 끝난 작업 알림을 쥐고 있다가 탭으로 돌아오면 내놓는다. 가려진 탭에서 토스트를 띄우면 시간이 다 돼
 * 사라지고, 돌아올 때 탭 제목의 수도 지워져 실패 이유를 읽을 길이 없기 때문이다.
 * 한꺼번에 너무 많이 띄우지 않게 `limit` 개만 보인다: 중요한 것(실패, 중단)을 최근 것부터 먼저 고르고, 남은 자리를
 * 최근 완료로 채워 온 차례로 내놓는다. 나머지는 수(`more`)만 준다.
 */
export class HeldNotices<T> {
  readonly #items: T[] = [];
  readonly #important: (item: T) => boolean;
  readonly #limit: number;

  constructor(important: (item: T) => boolean, limit: number) {
    this.#important = important;
    this.#limit = limit;
  }

  hold(item: T): void {
    this.#items.push(item);
  }

  /** 쥐고 있는 수(탭 제목 앞에 적는다). */
  get size(): number {
    return this.#items.length;
  }

  /** 쥔 것을 내놓고 비운다. */
  release(): { readonly shown: readonly T[]; readonly more: number } {
    const all = this.#items.splice(0).map((item, at) => ({ item, at, important: this.#important(item) }));
    const recent = [...all].reverse();
    const picked = [...recent.filter((e) => e.important), ...recent.filter((e) => !e.important)]
      .slice(0, this.#limit)
      .sort((a, b) => a.at - b.at);
    return { shown: picked.map((e) => e.item), more: all.length - picked.length };
  }
}

/** 그 작업의 결과가 보이는 화면. */
export function jobHref(job: JobView): string {
  switch (job.kind) {
    case 'OVERVIEW':
    case 'STATUS':
    case 'CLAIM_CHECK':
      return hrefOf('overview');
    case 'ANALYZE':
      return hrefOf('literature', { tab: 'library', ref: job.referenceId });
    case 'COMPARE':
    case 'VERIFY':
      return hrefOf('literature', { tab: 'compare' });
    case 'SEARCH':
      return hrefOf('literature', { tab: 'search' });
    case 'CHAT':
    case 'CHAT_RUN':
      return hrefOf('chat', { job: job.id });
    case 'EXP_PLAN':
    case 'EXP_RUN':
    case 'EXP_VERIFY':
      return hrefOf('experiments', { id: job.experimentId });
    case 'CLAIMS':
    case 'DIRECTION':
      return hrefOf('start');
    case 'H_MANAGER':
      return hrefOf('chat');
    case 'H_WORK':
    case 'H_VERIFY':
    case 'H_AUDIT':
      return hrefOf('overview');
    case 'H_PAPER':
      return '/?view=paper';
    case 'H_OBJECT':
      return hrefOf('start');
    case 'H_SUBMIT':
    case 'H_REPLY':
      return '/?view=submit';
  }
}

export interface JobNotice {
  readonly text: string;
  readonly kind: 'ok' | 'err' | 'warn';
  readonly href: string;
}

const RESULT: Readonly<Record<'DONE' | 'FAILED' | 'ABORTED', { readonly word: string; readonly kind: JobNotice['kind'] }>> = {
  DONE: { word: '완료', kind: 'ok' },
  FAILED: { word: '실패', kind: 'err' },
  ABORTED: { word: '중단', kind: 'warn' },
};

/**
 * 끝난 작업의 알림: `논문 분석 완료: attention.pdf`. 실패는 다음 줄에 이유의 첫 줄(앞 {@link REASON_CHARS}자)을 붙인다.
 * 지금 보는 프로젝트가 아닌 작업이면 `otherProject`(그 프로젝트 이름)를 뒤에 붙인다.
 */
export function jobNotice(job: JobView, otherProject: string | null): JobNotice {
  const label = jobKindLabel(job.kind);
  const r = RESULT[job.status === 'FAILED' || job.status === 'ABORTED' ? job.status : 'DONE'];
  const subject = subjectOf(job.title, label);
  const head = `${label} ${r.word}${subject === '' ? '' : `: ${subject}`}${otherProject === null ? '' : ` · ${otherProject}`}`;
  const reason = job.status === 'FAILED' ? firstLine(job.error ?? '') : '';
  return { text: reason === '' ? head : `${head}\n${reason}`, kind: r.kind, href: jobHref(job) };
}

/** 제목에서 종류 이름을 뗀 나머지. 제목이 종류 이름뿐이면(현황 정리) 빈 글이다. */
function subjectOf(title: string, label: string): string {
  const rest = stripKind(title, label).trim();
  return rest === label ? '' : rest;
}

/** 화면이 무엇을 보일지 고르는 쿼리. 대화의 `job` 은 그 차례를 잠깐 강조할 뿐이라 들지 않는다. */
const VIEW_KEYS = ['tab', 'id', 'ref', 'task', 'run', 'view', 'decide'] as const;

/**
 * 지금 주소(`current`)가 알림의 이동 주소(`href`)와 같은 화면인지. 경로가 같고 {@link VIEW_KEYS} 의 값이 같아야 한다
 * (한쪽에만 있어도 다른 화면이다: 실험 목록과 실험 상세). 문헌의 `tab` 은 없으면 `literatureTab` 이 정한다.
 */
export function isViewing(href: string, current: string): boolean {
  const a = new URL(href, 'http://local');
  const b = new URL(current, 'http://local');
  const path = (u: URL) => u.pathname.replace(/\/+$/, '') || '/';
  const value = (u: URL, key: string) => (key === 'tab' ? literatureTab(u.searchParams) : u.searchParams.get(key));
  return path(a) === path(b) && VIEW_KEYS.every((k) => value(a, k) === value(b, k));
}

/**
 * 토스트를 건너뛸 알림: 지금 보는 프로젝트의 지금 보는 화면에서 끝난 완료 알림. 결과가 화면에 바로 나와 토스트가 겹친다
 * (대화는 차례마다 답이 나온다). 실패와 중단은 이유를 보이지 않는 화면(비교, 검색)이 있어 늘 띄운다.
 */
export function quietOnScreen(notice: JobNotice, sameProject: boolean, current: string): boolean {
  return notice.kind === 'ok' && sameProject && isViewing(notice.href, current);
}

function firstLine(text: string): string {
  const chars = [...(text.split(/\r?\n/).find((l) => l.trim() !== '') ?? '').trim()];
  return chars.length <= REASON_CHARS ? chars.join('') : `${chars.slice(0, REASON_CHARS).join('')}…`;
}

/** 탭 제목: 탭이 가려진 사이 끝난 작업 수를 앞에 붙인다(`(2) 현황 · …`). */
export function titleWithUnseen(title: string, unseen: number): string {
  return unseen > 0 ? `(${unseen}) ${title}` : title;
}

/** 위 막대에 적을 「지금 도는 작업」: 종류와 제목(종류 이름뿐인 제목은 빈 글). 여럿이면 가장 먼저 시작한 것. 없으면 null. */
export function runningText(jobs: readonly JobView[]): { readonly label: string; readonly title: string } | null {
  const running = jobs
    .filter((j) => j.status === 'RUNNING')
    .sort((a, b) => (a.startedAt ?? a.createdAt) - (b.startedAt ?? b.createdAt) || a.id - b.id)[0];
  if (running === undefined) {
    return null;
  }
  const label = jobKindLabel(running.kind);
  return { label, title: subjectOf(running.title, label) };
}
