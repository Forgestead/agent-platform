import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { SETUP_KINDS } from '../api/research.ts';
import type { SetupBrief, SetupFile, SetupView } from '../api/setup.ts';
import type { ResearchSetupRow } from '../db/schema.ts';
import { ConflictError } from '../errors.ts';
import type { GitOps } from '../harness/git.ts';
import type { GitHost } from '../harness/github.ts';
import type { JobService } from '../jobs/job-service.ts';
import type { ProjectService } from '../project/project-service.ts';
import { RESEARCH_MD } from '../project/research-md.ts';
import { buildGovernance } from './build.ts';
import { publishMain, publishState } from './publish.ts';
import { CLAUDE_MD, renderFiles } from './render.ts';
import { currentReview, type SetupStore, stepOf } from './setup-store.ts';

export interface SetupFlowDeps {
  readonly store: SetupStore;
  readonly projects: ProjectService;
  readonly jobs: JobService;
  readonly git: GitOps;
  readonly host: GitHost;
  readonly now?: () => Date;
}

/**
 * 「새 연구 시작하기」의 진행: 주제 -> 주장 후보(CLAIMS) -> 연구자가 고름 -> 기준 문서 초안(DIRECTION) -> 확인하고 만들기 -> 올리기.
 * 한 프로젝트에서 작업이나 만들기가 도는 동안에는 다른 단계 요청을 받지 않는다(409).
 */
export class SetupFlow {
  readonly #d: SetupFlowDeps;
  /** 파일을 만들거나 올리는 중인 프로젝트. */
  readonly #writing = new Set<number>();

  constructor(deps: SetupFlowDeps) {
    this.#d = deps;
  }

  /** 시작하지 않았으면 null. */
  async view(projectId: number): Promise<SetupView | null> {
    const { root } = this.#d.projects.get(projectId);
    const row = this.#d.store.find(projectId);
    if (row === null) {
      return null;
    }
    const step = stepOf(row);
    return {
      step,
      brief: row.brief,
      proposal: row.proposal,
      claim: row.claim,
      draft: row.draft,
      review: currentReview(row),
      files: step === 'DOCS' ? this.#files(row) : [],
      jobId: this.#active(projectId)?.id ?? null,
      error: row.error,
      publish: step === 'DONE' && existsSync(root) ? await publishState(root, this.#d.git) : null,
    };
  }

  start(projectId: number): void {
    this.#d.store.start(projectId);
  }

  cancel(projectId: number): void {
    this.#requireIdle(projectId);
    this.#d.store.remove(projectId);
  }

  brief(projectId: number, input: Partial<Record<keyof SetupBrief, string>>): Job {
    this.#requireIdle(projectId);
    const row = this.#d.store.setBrief(projectId, input);
    return this.#d.jobs.setup('CLAIMS', projectId, row.brief?.topic ?? '', null);
  }

  /** 질문에 답하거나 의견을 주고 후보를 다시 받는다. 후보가 없으면(앞 작업 실패) 답 없이 다시 한다. */
  claims(projectId: number, feedback: string): Job {
    const row = this.#at(projectId, 'CLAIM');
    const text = this.#feedback(feedback, row.proposal !== null);
    this.#d.store.clearError(projectId);
    return this.#d.jobs.setup('CLAIMS', projectId, text ?? row.brief?.topic ?? '', text);
  }

  choose(projectId: number, claim: string): Job {
    this.#at(projectId, 'CLAIM');
    const row = this.#d.store.choose(projectId, claim);
    return this.#d.jobs.setup('DIRECTION', projectId, row.claim ?? '', null);
  }

  unchoose(projectId: number): void {
    this.#at(projectId, 'DOCS');
    this.#d.store.unchoose(projectId);
  }

  draft(projectId: number, feedback: string): Job {
    const row = this.#at(projectId, 'DOCS');
    const text = this.#feedback(feedback, row.draft !== null);
    this.#d.store.clearError(projectId);
    return this.#d.jobs.setup('DIRECTION', projectId, text ?? row.claim ?? '', text);
  }

  /** 기준 문서와 훅을 만들어 커밋한다. */
  async build(projectId: number): Promise<void> {
    const row = this.#at(projectId, 'DOCS');
    if (row.draft === null) {
      throw new ConflictError('기준 문서 초안이 나온 뒤에 만들 수 있습니다.');
    }
    const { root, stage } = this.#d.projects.requireFolder(projectId);
    await this.#exclusive(projectId, () => buildGovernance(root, this.#files(row)));
    this.#d.store.finish(projectId);
    this.#d.projects.refreshQuestion(projectId);
    if (stage === 'TOPIC') {
      this.#d.projects.setStage(projectId, 'HYPOTHESIS');
    }
  }

  async publish(projectId: number, repoName: string): Promise<void> {
    this.#at(projectId, 'DONE');
    const { root } = this.#d.projects.requireFolder(projectId);
    await this.#exclusive(projectId, () => publishMain(root, repoName, this.#d.git, this.#d.host));
  }

  async #exclusive(projectId: number, work: () => Promise<void>): Promise<void> {
    this.#writing.add(projectId);
    try {
      await work();
    } finally {
      this.#writing.delete(projectId);
    }
  }

  #at(projectId: number, step: 'CLAIM' | 'DOCS' | 'DONE'): ResearchSetupRow {
    this.#requireIdle(projectId);
    const row = this.#d.store.get(projectId);
    if (stepOf(row) !== step) {
      throw new ConflictError('지금 단계에서 할 수 없는 요청입니다. 화면을 새로 고쳐 주세요.');
    }
    return row;
  }

  #requireIdle(projectId: number): void {
    if (this.#active(projectId) !== undefined || this.#writing.has(projectId)) {
      throw new ConflictError('진행 중인 작업이 끝난 뒤 다시 시도해 주세요.');
    }
  }

  #active(projectId: number): Job | undefined {
    return this.#d.jobs.store.list({ scope: String(projectId), kinds: SETUP_KINDS, statuses: ['QUEUED', 'RUNNING'] })[0];
  }

  #feedback(value: string, required: boolean): string | null {
    const text = value.trim();
    if (text === '' && required) {
      throw new InputError('의견을 입력해 주세요.');
    }
    return text === '' ? null : text;
  }

  #files(row: ResearchSetupRow): SetupFile[] {
    const { name, root } = this.#d.projects.get(row.projectId);
    if (row.brief === null || row.claim === null || row.draft === null) {
      return [];
    }
    const now = (this.#d.now ?? (() => new Date()))();
    return renderFiles({
      name,
      brief: row.brief,
      claim: row.claim,
      proposal: row.proposal,
      draft: row.draft,
      today: [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-'),
      hasClaudeMd: existsSync(join(root, CLAUDE_MD)),
      hasResearchMd: existsSync(join(root, RESEARCH_MD)),
    });
  }
}
