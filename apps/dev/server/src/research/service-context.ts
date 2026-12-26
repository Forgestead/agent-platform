import { resolve } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';

import type { CodingAgent } from '../agent/coding-agent.ts';
import type { ImageAttachments } from '../attach/images.ts';
import type { IssueConfig } from '../config/issue.ts';
import type { ResearchConfig } from '../config/research.ts';
import { ERROR, type IssueEventBus, STATE } from '../issue/event-bus.ts';
import type { GitRunner } from '../issue/git-runner.ts';
import type { GitHubClient } from '../issue/github-client.ts';
import type { Project } from '../issue/github-repos.ts';
import type { Notifications } from '../notify/notifications.ts';
import type { AgentModels } from '../setting/agent-settings.ts';
import { ABORTED, DONE, eventId, isPlanDraft, KIND_CONVENTIONS, projectList, type ResearchJob } from './job.ts';
import type { ResearchJobStore } from './job-store.ts';
import type { Ref } from './prompts.ts';
import { ResearchQueue } from './queue.ts';
import { ResearchRun } from './run.ts';
import { abbreviate, splitEntry } from './texts.ts';
import { ResearchView } from './view.ts';

export interface ResearchServiceDeps {
  readonly config: ResearchConfig;
  readonly issue: Pick<IssueConfig, 'enabled' | 'analyzeTools'>;
  readonly jobs: ResearchJobStore;
  readonly agent: Pick<CodingAgent, 'run' | 'kill' | 'runInfo'>;
  readonly git: Pick<GitRunner, 'prepareReference' | 'referenceChanges' | 'resetReference'>;
  readonly github: Pick<GitHubClient, 'branches' | 'branchExists'>;
  /** 대상 프로젝트 목록과 저장소 정보(이슈 에이전트와 같은 목록을 쓴다). */
  readonly projects: { projects(): string[]; project(path: string): Promise<Project> };
  readonly events: Pick<IssueEventBus, 'emit' | 'eventsIn'>;
  readonly models: () => AgentModels;
  readonly usage: { isLimited(): boolean; limitUntilText(): string | null };
  readonly notifications: Pick<Notifications, 'add'>;
  readonly attachments: ImageAttachments;
  /** 계획 초안이 끝났다(성공, 실패, 중단). 알림은 받는 쪽이 낸다. */
  readonly onPlanDraft?: () => void;
  readonly newId?: () => string;
  readonly now?: () => number;
}

/** 질의 서비스의 부품이 함께 쓰는 의존과 메모리 상태. */
export class ResearchContext {
  readonly d: ResearchServiceDeps;
  readonly newId: () => string;
  readonly now: () => number;
  runningId: number | null = null;
  readonly abortRequested = new Set<number>();
  /** 검증자처럼 본 세션과 따로 도는 세션의 id(중단 때 함께 끝낸다). */
  readonly sideSessions = new Map<number, string>();
  limitLogged = false;
  pump: Promise<void> = Promise.resolve();

  readonly queue: ResearchQueue;
  readonly run: ResearchRun;
  readonly view: ResearchView;

  constructor(deps: ResearchServiceDeps) {
    this.d = deps;
    this.newId = deps.newId ?? (() => crypto.randomUUID());
    this.now = deps.now ?? Date.now;

    this.queue = new ResearchQueue(this);
    this.run = new ResearchRun(this);
    this.view = new ResearchView(this);
  }

  /** 질의는 GitHub 연결(이슈 에이전트 설정)을 함께 쓴다 — 둘 다 켜져 있어야 한다. */
  get enabled(): boolean {
    return this.d.config.enabled && this.d.issue.enabled;
  }

  finish(j: ResearchJob, state: string, result: string | null, error: string | null): void {
    const { jobs, events, notifications } = this.d;
    const from = j.state; // 대기열에서 닫는 질의는 NEW 에서 바로 끝난다
    j.state = state;
    j.resultMd = result;
    j.lastError = error;
    j.finishedAt = new Date(this.now());
    jobs.update(j);
    const eid = eventId(j.id);
    if (error !== null) {
      events.emit(eid, ERROR, error);
    }
    events.emit(eid, STATE, `${from} → ${state}`, state);
    if (isPlanDraft(j)) {
      this.d.onPlanDraft?.();
      return;
    }
    const done = state === DONE;
    const aborted = state === ABORTED;
    const level = done ? 'ok' : aborted ? 'warn' : 'err';
    const how = done ? '완료' : aborted ? '중단' : '실패';
    if (j.kind === KIND_CONVENTIONS) {
      const path = splitEntry(projectList(j.projects)[0] ?? '').path;
      notifications.add('research', level, `코드 관례 초안 ${how}: ${path}`, error, `/settings#s=projects&p=${encodeURIComponent(path)}`);
      return;
    }
    notifications.add('research', level, `조사 #${j.id} ${how}: ${abbreviate(j.question, 80)}`, error, `/research#r=${j.rootId}`);
  }

  /**
   * 세션이 작업 디렉터리(첫 저장소) 밖에서 읽을 폴더: 나머지 저장소의 worktree 와 **스레드의 이 질의까지의 모든** 첨부 폴더. 엔진은 이 밖의
   * 작업 디렉터리 밖을 읽기 도구로 열지 않는다(3.8.2). 후속 질문은 뿌리 세션을 이어 쓰므로 앞 질문의 첨부 경로가 세션 맥락에 남아 있다 —
   * 「그 스크린샷 다시 봐」가 앞 질문의 첨부를 읽을 수 있어야 한다. 지운 첨부(보관 기간이 지난 스레드)는 `readDir` 가 빼고 돌려준다.
   */
  readDirs(j: ResearchJob, refs: readonly Ref[]): string[] {
    const { jobs, attachments } = this.d;
    const thread = jobs.findThread(j.rootId).filter((x) => x.id <= j.id);
    const asked = thread.some((x) => x.id === j.id) ? thread : [...thread, j];
    const attach = [...new Set(asked.map((x) => attachments.readDir(x)).filter((d): d is string => d !== null))];
    return [...refs.slice(1).map((r) => resolve(r.dir)), ...attach];
  }

  /** 실행 뒤 참고 worktree 에 변경이 생겼으면 되돌린다(읽기 전용 약속을 어긴 것). */
  async guard(refs: readonly Ref[], eid: number): Promise<void> {
    for (const r of refs) {
      try {
        const changes = await this.d.git.referenceChanges(r.dir);
        if (changes.trim() !== '') {
          await this.d.git.resetReference(r.dir);
          this.d.events.emit(eid, ERROR, `⚠ 저장소 ${r.path}에 변경이 생겨 되돌렸습니다(읽기 전용)`, changes);
        }
      } catch (e) {
        log.warn(`질의 참고 저장소 ${r.path} 검사 실패: ${String(e)}`);
      }
    }
  }
}
