import type { AutoLimitsView } from '@forgestead/agent-core/api/auto.ts';
import type { AutoLimit } from '@forgestead/agent-core/auto/limits.ts';
import type { AutoGate } from '@forgestead/agent-core/auto/pace.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { PlanList, PlanRow, PlanView } from '../api/plan.ts';
import type { IssueAgentService } from '../issue/agent-service.ts';
import type { GitHubClient } from '../issue/github-client.ts';
import { isClosed } from '../issue/github-issues.ts';
import type { IssueProjects } from '../issue/projects.ts';
import { ABORTED as SESSION_ABORTED, DONE as SESSION_DONE, isActive, type IssueSession } from '../issue/session.ts';
import type { IssueSessionStore } from '../issue/session-store.ts';
import type { Notifications } from '../notify/notifications.ts';
import { DONE as JOB_DONE, isActive as isJobActive, KIND_PLAN } from '../research/job.ts';
import type { ResearchService } from '../research/service.ts';
import { abbreviate } from '../research/texts.ts';
import { type DraftIssue, MAX_ISSUE_BODY, MAX_ISSUE_TITLE, MAX_PLAN_ISSUES, parseDraft } from './draft.ts';
import type { Plan, PlanIssue, PlanStore } from './store.ts';

export interface PlanServiceDeps {
  readonly store: PlanStore;
  readonly research: Pick<ResearchService, 'enabled' | 'submit' | 'find' | 'abort'>;
  readonly issues: Pick<IssueAgentService, 'enabled' | 'createIssue' | 'startIssue'>;
  readonly sessions: Pick<IssueSessionStore, 'findByIssue'>;
  readonly github: Pick<GitHubClient, 'issue' | 'pullStatus'>;
  readonly projects: Pick<IssueProjects, 'projects' | 'devBranch'>;
  readonly notifications: Pick<Notifications, 'add'>;
  /** 통합 화면의 배분. 막으면 다음 이슈를 스스로 시작하지 않는다 */
  readonly pace: Pick<AutoGate, 'hold'>;
  /** 계획의 시간대와 하루 한도. 배분처럼 다음 이슈만 막는다 */
  readonly limit: Pick<AutoLimit, 'hold' | 'view' | 'save'>;
  readonly now?: () => number;
}

const LIST_MAX = 100;
/** 사람이 병합할 PR 을 GitHub 에서 다시 보는 간격 */
const MERGE_POLL_MS = 5 * 60_000;
const WAITS_MERGE = 'PR 병합을 기다립니다. 병합하면 다음 이슈로 넘어갑니다.';

type Progress = 'going' | 'merge' | 'done' | { readonly stopped: string };

/**
 * 계획: 목표를 적으면 조사가 이슈로 나누고, 사용자가 승인하면 위에서부터 하나씩 GitHub 에 등록해 이슈 에이전트에 넘긴다.
 *
 * - 초안은 조사(`research/`)의 한 형식이다. 읽기 전용 작업트리, 대기열, 사용량 한도, 2차 검증을 그대로 쓴다.
 * - 다음 이슈는 앞 이슈의 PR 이 병합된 뒤에 시작한다. 뒤 이슈가 앞 이슈의 코드 위에서 나오게 하려는 것이다.
 * - 이슈가 실패하거나 중단되면 계획을 멈추고 알린다. 다시 시도할지 건너뛸지는 사용자가 정한다.
 *
 * 상태를 바꾸는 일은 한 줄로 세운다. 1분 확인과 화면의 요청이 겹쳐 같은 이슈를 두 번 등록하지 않게 하려는 것이다.
 */
export class PlanService {
  readonly #d: PlanServiceDeps;
  readonly #now: () => number;
  #line: Promise<unknown> = Promise.resolve();
  readonly #mergeCheckedAt = new Map<number, number>();

  constructor(deps: PlanServiceDeps) {
    this.#d = deps;
    this.#now = deps.now ?? Date.now;
  }

  get enabled(): boolean {
    return this.#d.research.enabled && this.#d.issues.enabled();
  }

  // ---------------------------------------------------------------- 조회

  list(): PlanList {
    return {
      enabled: this.enabled,
      projects: this.#d.projects.projects(),
      plans: this.#d.store.recent(LIST_MAX).map((p) => this.#row(p, this.#d.store.issues(p.id))),
    };
  }

  view(id: number): PlanView | null {
    const p = this.#d.store.find(id);
    if (p === null) {
      return null;
    }
    const issues = this.#d.store.issues(id);
    return {
      ...this.#row(p, issues),
      goal: p.goal,
      summary: p.summary,
      jobId: p.jobId,
      createdAt: p.createdAt.toISOString(),
      issues: issues.map((i) => {
        const s = this.#session(p, i);
        return {
          id: i.id,
          title: i.title,
          body: i.body,
          state: i.state,
          number: i.issueNumber,
          url: i.issueUrl,
          session: s === null ? null : { id: s.id, state: s.state, prUrl: s.prUrl },
        };
      }),
    };
  }

  /** 끝나지 않은 계획(통합 화면의 현황) */
  open(): PlanView[] {
    return this.#d.store
      .inStates(['DRAFTING', 'REVIEW', 'RUNNING', 'PAUSED', 'FAILED'])
      .map((p) => this.view(p.id))
      .filter((p) => p !== null);
  }

  limits(): AutoLimitsView {
    return this.#d.limit.view();
  }

  /** 저장하고, 풀렸으면 바로 이어 간다. */
  saveLimits(body: unknown): void {
    this.#d.limit.save(body);
    void this.tick();
  }

  /** 다음 이슈를 스스로 시작하지 않는 이유. 없으면 null */
  #held(): string | null {
    return this.#d.pace.hold()?.text ?? this.#d.limit.hold();
  }

  #row(p: Plan, issues: readonly PlanIssue[]): PlanRow {
    const current = p.state === 'RUNNING' || p.state === 'PAUSED' ? currentOf(issues) : undefined;
    const sessions = issues.map((i) => this.#session(p, i));
    const running = current === undefined ? null : sessions[issues.indexOf(current)]!;
    return {
      id: p.id,
      project: p.projectPath,
      title: p.title,
      state: p.state,
      note: p.note,
      held: p.state === 'PAUSED' && p.heldByUser,
      waiting: p.state === 'RUNNING' && current?.issueNumber === null ? this.#held() : null,
      finished: issues.filter((i) => i.state === 'DONE' || i.state === 'SKIPPED').length,
      total: issues.length,
      current: current?.title ?? null,
      currentSession: running === null ? null : { id: running.id, state: running.state },
      sessionIds: sessions.flatMap((s) => (s === null ? [] : [s.id])),
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  // ---------------------------------------------------------------- 초안

  async create(project: string, goal: string): Promise<number> {
    const text = goal.trim();
    if (text === '') {
      throw new InputError('목표를 입력하세요.');
    }
    const path = this.#d.projects.projects().find((p) => p.toLowerCase() === project.trim().toLowerCase());
    if (path === undefined) {
      throw new InputError('대상 프로젝트를 선택하세요.');
    }
    const jobId = await this.#draft(path, text);
    const firstLine = text.split('\n')[0]!;
    return this.#d.store.insert({ projectPath: path, goal: text, title: abbreviate(firstLine, 80), jobId }).id;
  }

  /** 의견을 받아 초안을 다시 만든다. 실패한 초안이면 의견 없이도 다시 시도한다. */
  revise(id: number, opinion: string): Promise<void> {
    return this.#serial(async () => {
      const p = this.#need(id, ['REVIEW', 'FAILED'], '승인하기 전에만 다시 나눌 수 있습니다.');
      const text = opinion.trim();
      const { store, research } = this.#d;
      let jobId: number;
      if (p.state === 'FAILED') {
        jobId = await this.#draft(p.projectPath, text === '' ? p.goal : `${p.goal}\n\n추가 의견: ${text}`);
      } else {
        if (text === '') {
          throw new InputError('바꿀 내용을 입력하세요.');
        }
        // 화면에서 직접 고친 목록을 초안 세션은 모른다
        const now = store.issues(id).map((i, n) => `${n + 1}. ${i.title}`);
        const question = `${text}\n\n지금 이슈 목록:\n${now.join('\n')}`;
        jobId = (await research.submit({ question, parentId: p.jobId, kind: KIND_PLAN, requester: 'plan' })).id;
      }
      store.update(id, { state: 'DRAFTING', jobId, note: null });
    });
  }

  async #draft(path: string, goal: string): Promise<number> {
    // 이슈 에이전트가 고칠 브랜치를 조사한다
    const branch = await this.#d.projects.devBranch(path);
    const job = await this.#d.research.submit({ question: goal, projects: [`${path}@${branch}`], kind: KIND_PLAN, requester: 'plan' });
    return job.id;
  }

  /** 끝난 초안을 계획에 옮긴다. */
  #settleDraft(p: Plan): void {
    const { store, research, notifications } = this.#d;
    const job = p.jobId === null ? null : research.find(p.jobId);
    if (job !== null && isJobActive(job)) {
      return;
    }
    const draft = job?.state === JOB_DONE ? parseDraft(job.resultMd ?? '') : null;
    if (draft !== null && draft.issues.length > 0) {
      store.replaceIssues(p.id, draft.issues);
      const title = draft.title ?? p.title;
      store.update(p.id, { state: 'REVIEW', title: abbreviate(title, 120), summary: draft.summary, note: null });
      notifications.add('plan', 'wait', `계획 승인 대기: ${title}`, `이슈 ${draft.issues.length}개로 나눴습니다.`, linkOf(p));
      return;
    }
    const why = draft !== null ? '조사 결과에서 이슈를 찾지 못했습니다.' : (job?.lastError ?? '조사 기록을 찾을 수 없습니다.');
    // 고쳐 달라고 한 초안이 실패했으면 앞의 초안을 그대로 둔다
    const kept = store.issues(p.id).length > 0;
    store.update(p.id, { state: kept ? 'REVIEW' : 'FAILED', note: kept ? `다시 나누지 못했습니다: ${why}` : why });
    notifications.add('plan', 'err', `계획 초안 실패: ${p.title}`, why, linkOf(p));
  }

  /** 승인 전에 이슈 목록을 바꾼다(수정, 삭제, 추가, 순서). */
  editIssues(id: number, issues: readonly DraftIssue[]): Promise<void> {
    return this.#serial(() => {
      this.#need(id, ['REVIEW'], '승인하기 전에만 이슈를 수정할 수 있습니다.');
      if (issues.length === 0 || issues.length > MAX_PLAN_ISSUES) {
        throw new InputError(`이슈는 1~${MAX_PLAN_ISSUES}개여야 합니다.`);
      }
      const clean = issues.map((i) => ({ title: i.title.trim(), body: i.body.trim() }));
      if (clean.some((i) => i.title === '' || i.title.length > MAX_ISSUE_TITLE)) {
        throw new InputError(`이슈 제목은 1~${MAX_ISSUE_TITLE}자여야 합니다.`);
      }
      if (clean.some((i) => i.body.length > MAX_ISSUE_BODY)) {
        throw new InputError(`이슈 본문은 ${MAX_ISSUE_BODY}자까지입니다.`);
      }
      this.#d.store.replaceIssues(id, clean);
      this.#d.store.update(id, {});
    });
  }

  // ---------------------------------------------------------------- 진행

  /** 승인. 첫 이슈를 바로 등록하고 시작한다. */
  approve(id: number): Promise<void> {
    return this.#serial(async () => {
      this.#need(id, ['REVIEW'], '승인을 기다리는 계획이 아닙니다.');
      this.#requireAgent();
      this.#d.store.update(id, { state: 'RUNNING', note: null, heldByUser: false });
      await this.#advance(id);
    });
  }

  /** 다음 이슈를 시작하지 않는다. 지금 이슈는 이슈 에이전트가 끝까지 진행한다. */
  pause(id: number): Promise<void> {
    return this.#serial(() => {
      this.#need(id, ['RUNNING'], '진행 중인 계획이 아닙니다.');
      this.#d.store.update(id, { state: 'PAUSED', note: null, heldByUser: true });
    });
  }

  /** 이어서 진행한다. 지금 이슈가 실패했거나 중단됐으면 다시 시작한다. */
  resume(id: number): Promise<void> {
    return this.#serial(async () => {
      const p = this.#need(id, ['PAUSED'], '일시정지한 계획이 아닙니다.');
      this.#requireAgent();
      const { store, issues } = this.#d;
      const cur = currentOf(store.issues(id));
      if (cur?.issueNumber != null) {
        this.#mergeCheckedAt.delete(cur.id);
        if (typeof (await this.#progress(p, cur)) === 'object') {
          const r = await issues.startIssue(p.projectPath, cur.issueNumber);
          if (!r.ok) {
            throw new InputError(r.result);
          }
        }
      }
      store.update(id, { state: 'RUNNING', note: null, heldByUser: false });
      await this.#advance(id);
    });
  }

  /** 멈춘 이슈를 건너뛰고 다음으로 넘어간다. GitHub 이슈는 그대로 둔다. */
  skip(id: number): Promise<void> {
    return this.#serial(async () => {
      const p = this.#need(id, ['PAUSED'], '일시정지한 계획에서만 건너뛸 수 있습니다.');
      this.#requireAgent();
      const { store } = this.#d;
      const cur = currentOf(store.issues(id));
      const session = cur === undefined ? null : this.#session(p, cur);
      if (session !== null && isActive(session)) {
        throw new InputError('이슈 에이전트가 진행 중인 이슈입니다. 작업 화면에서 중단한 뒤 건너뛰세요.');
      }
      if (cur !== undefined) {
        store.updateIssue(cur, { state: 'SKIPPED' });
      }
      store.update(id, { state: 'RUNNING', note: null, heldByUser: false });
      await this.#advance(id);
    });
  }

  /** 끝내지 않고 닫는다. 등록한 이슈와 진행 중인 세션은 건드리지 않는다. */
  close(id: number): Promise<void> {
    return this.#serial(() => {
      const p = this.#need(id, ['DRAFTING', 'REVIEW', 'RUNNING', 'PAUSED', 'FAILED'], '이미 끝난 계획입니다.');
      this.#d.store.update(id, { state: 'CLOSED', note: null });
      if (p.state === 'DRAFTING' && p.jobId !== null) {
        this.#d.research.abort(p.jobId);
      }
    });
  }

  /** 끝난 초안을 옮기고, 진행 중인 계획을 한 걸음 나아가게 한다. 1분마다, 그리고 초안이 끝날 때 부른다. */
  tick(): Promise<void> {
    return this.#serial(async () => {
      const { store } = this.#d;
      for (const p of store.inStates(['DRAFTING'])) {
        try {
          this.#settleDraft(p);
        } catch (e) {
          log.warn(`계획 #${p.id} 초안 정리 실패: ${messageOf(e)}`);
        }
      }
      if (!this.enabled) {
        return;
      }
      for (const p of store.inStates(['PAUSED'])) {
        // 작업 화면에서 다시 시작했으면 계획도 이어 간다
        const cur = p.heldByUser ? undefined : currentOf(store.issues(p.id));
        const session = cur === undefined ? null : this.#session(p, cur);
        if (session !== null && isActive(session)) {
          store.update(p.id, { state: 'RUNNING', note: null });
        }
      }
      for (const p of store.inStates(['RUNNING'])) {
        try {
          await this.#advance(p.id, true);
        } catch (e) {
          log.warn(`계획 #${p.id} 확인 실패: ${messageOf(e)}`);
        }
      }
    });
  }

  /** `auto`: 사용자가 누른 것이 아니다. 배분이나 한도가 막으면 다음 이슈를 등록하지 않고 다음 확인 때 다시 본다. */
  async #advance(id: number, auto = false): Promise<void> {
    const { store, notifications } = this.#d;
    for (;;) {
      const p = store.find(id)!;
      const all = store.issues(id);
      const cur = currentOf(all);
      if (cur === undefined) {
        const skipped = all.filter((i) => i.state === 'SKIPPED').length;
        store.update(id, { state: 'DONE', note: null });
        const body = `이슈 ${all.length - skipped}개를 마쳤습니다.${skipped > 0 ? ` 건너뛴 이슈 ${skipped}개` : ''}`;
        notifications.add('plan', 'ok', `계획 완료: ${p.title}`, body, linkOf(p));
        return;
      }
      if (cur.issueNumber === null) {
        if (auto && this.#held() !== null) {
          if (p.note !== null) {
            store.update(id, { note: null });
          }
          return;
        }
        await this.#launch(p, cur, all);
        return;
      }
      const at = await this.#progress(p, cur);
      if (at === 'done') {
        store.updateIssue(cur, { state: 'DONE' });
        this.#mergeCheckedAt.delete(cur.id);
        continue;
      }
      if (typeof at === 'object') {
        this.#stop(p, at.stopped);
        return;
      }
      const note = at === 'merge' ? WAITS_MERGE : null;
      if (p.note !== note) {
        store.update(id, { note });
      }
      return;
    }
  }

  /** GitHub 에 등록하고 이슈 에이전트의 큐에 넣는다. */
  async #launch(p: Plan, issue: PlanIssue, all: readonly PlanIssue[]): Promise<void> {
    const { store, issues } = this.#d;
    const body = `${issue.body}\n\n---\n계획: ${p.title} (${all.indexOf(issue) + 1}/${all.length})`;
    const r = await issues.createIssue(p.projectPath, issue.title, body, true);
    if (!r.ok) {
      this.#stop(p, r.result);
      return;
    }
    const number = Number(r.ref.slice(r.ref.lastIndexOf('#') + 1));
    store.updateIssue(issue, { state: 'RUNNING', issueNumber: number, issueUrl: r.url });
    store.update(p.id, { note: null });
    if (this.#d.sessions.findByIssue(p.projectPath, number) === null) {
      this.#stop(p, r.result);
    }
  }

  async #progress(p: Plan, issue: PlanIssue): Promise<Progress> {
    const s = this.#session(p, issue);
    const ref = `#${issue.issueNumber}`;
    if (s === null) {
      return { stopped: `${ref} 이슈가 아직 시작되지 않았습니다.` };
    }
    if (isActive(s)) {
      return 'going';
    }
    if (s.state !== SESSION_DONE) {
      return { stopped: s.state === SESSION_ABORTED ? `${ref} 이슈가 중단됐습니다.` : `${ref} 이슈 실패: ${s.lastError ?? '이유 없음'}` };
    }
    if (s.mergedAt !== null) {
      return 'done';
    }
    // PR 뒤 자동화를 쓰지 않는 설정이면 세션은 PR 을 올리고 끝난다. 사람이 병합했는지 GitHub 에서 본다
    if (this.#now() - (this.#mergeCheckedAt.get(issue.id) ?? 0) < MERGE_POLL_MS) {
      return 'merge';
    }
    this.#mergeCheckedAt.set(issue.id, this.#now());
    try {
      return await this.#merged(p, issue, s);
    } catch (e) {
      log.warn(`계획 #${p.id} ${ref} 병합 확인 실패: ${messageOf(e)}`);
      return 'merge';
    }
  }

  async #merged(p: Plan, issue: PlanIssue, s: IssueSession): Promise<Progress> {
    const { github } = this.#d;
    if (s.prNumber !== null) {
      const pr = await github.pullStatus(p.projectPath, s.prNumber);
      if (pr.merged) {
        return 'done';
      }
      return pr.state === 'CLOSED' ? { stopped: `#${issue.issueNumber} 이슈의 PR이 병합되지 않고 닫혔습니다.` } : 'merge';
    }
    return isClosed(await github.issue(p.projectPath, issue.issueNumber!)) ? 'done' : 'merge';
  }

  #stop(p: Plan, why: string): void {
    const note = abbreviate(why, 500);
    this.#d.store.update(p.id, { state: 'PAUSED', note, heldByUser: false });
    this.#d.notifications.add('plan', 'warn', `계획 일시정지: ${p.title}`, note, linkOf(p));
  }

  #session(p: Plan, issue: PlanIssue): IssueSession | null {
    return issue.issueNumber === null ? null : this.#d.sessions.findByIssue(p.projectPath, issue.issueNumber);
  }

  #need(id: number, states: readonly Plan['state'][], refusal: string): Plan {
    const p = this.#d.store.find(id);
    if (p === null) {
      throw new InputError(`계획(#${id})을 찾을 수 없습니다.`);
    }
    if (!states.includes(p.state)) {
      throw new InputError(refusal);
    }
    return p;
  }

  #requireAgent(): void {
    if (!this.enabled) {
      throw new InputError('이슈 에이전트가 비활성 상태입니다. 설정 → GitHub 연결을 확인하세요.');
    }
  }

  #serial<T>(run: () => T | Promise<T>): Promise<T> {
    const next = this.#line.then(run);
    this.#line = next.catch(() => {});
    return next;
  }
}

/** 지금 차례: 끝나지도 건너뛰지도 않은 첫 이슈 */
function currentOf(issues: readonly PlanIssue[]): PlanIssue | undefined {
  return issues.find((i) => i.state === 'WAITING' || i.state === 'RUNNING');
}

function linkOf(p: Pick<Plan, 'id'>): string {
  return `/plan#p=${p.id}`;
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
