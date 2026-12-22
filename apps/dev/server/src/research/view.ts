import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { ResearchOverview } from '../api/lists.ts';
import type { ResearchBranches, ResearchOptions, ResearchThread } from '../api/research.ts';
import { EFFORTS, eventId, jobView, MODELS, projectList, type ResearchJob } from './job.ts';
import type { ResearchContext } from './service-context.ts';
import { splitEntry } from './texts.ts';

/** 화면 조회와 고를 것: 목록, 대화, 참고 프로젝트와 브랜치, 첨부. */
export class ResearchView {
  readonly #c: ResearchContext;

  constructor(c: ResearchContext) {
    this.#c = c;
  }

  overview(limit: number): ResearchOverview {
    const { jobs, agent, usage } = this.#c.d;
    const roots = jobs.findRoots(Math.max(1, Math.min(limit, 200)));
    const sum = new Map(jobs.summaries(roots.map((r) => r.id)).map((s) => [s.id, s]));
    const threads = roots.map((r) => {
      const s = sum.get(r.id);
      return {
        id: r.id,
        question: r.question,
        projects: projectList(r.projects),
        model: r.model,
        effort: r.effort,
        state: s?.state ?? r.state,
        followups: s?.followups ?? 0,
        verify: r.verify,
        verifyState: r.verifyState,
        kind: r.kind,
        requester: r.requester,
        createdAt: r.createdAt.toISOString(),
        updatedAt: (s?.updatedAt ?? r.updatedAt).toISOString(),
      };
    });
    let running: ResearchOverview['running'];
    if (this.#c.runningId !== null) {
      const job = jobs.find(this.#c.runningId);
      const info = job === null ? null : (agent.runInfo(job.claudeSessionId) ?? agent.runInfo(this.#c.sideSessions.get(job.id) ?? null));
      if (job !== null && info !== null) {
        running = { id: job.id, rootId: job.rootId, model: info.model, effort: info.effort, startedAt: info.startedAt };
      }
    }
    const limited = usage.isLimited();
    return {
      enabled: this.#c.enabled,
      threads,
      runningId: this.#c.runningId,
      ...(running === undefined ? {} : { running }),
      limited,
      limitUntil: limited ? usage.limitUntilText() : null,
    };
  }

  /** 스레드 상세: 첫 질문과 후속 항목 전부(결과 본문 포함) + 이벤트(모든 항목, id 순). 없으면 null. */
  thread(anyId: number, afterEventId: number, limit: number): ResearchThread | null {
    const { jobs, events } = this.#c.d;
    const j = jobs.find(anyId);
    if (j === null) {
      return null;
    }
    const items = jobs.findThread(j.rootId);
    const eventIds = items.map((x) => eventId(x.id));
    return { rootId: j.rootId, items: items.map(jobView), eventIds, events: events.eventsIn(eventIds, afterEventId, limit) };
  }

  find(id: number): ResearchJob | null {
    return this.#c.d.jobs.find(id);
  }

  options(): ResearchOptions {
    const { config, projects } = this.#c.d;
    const m = this.#c.d.models();
    return {
      enabled: this.#c.enabled,
      projects: projects.projects(),
      models: [...MODELS],
      efforts: [...EFFORTS],
      defaultModel: config.model ?? m.designModel,
      defaultEffort: config.effort ?? m.designEffort,
      timeoutMin: Math.floor(config.timeoutMs / 60_000),
      maxTurns: config.maxTurns,
      defaultVerify: config.verify,
    };
  }

  /** 브랜치 선택용: 프로젝트의 기본 브랜치와 브랜치 목록(최근 갱신 순). 대상 프로젝트만 조회한다. */
  async branches(
    project: string | null | undefined,
    search: string | null | undefined,
  ): Promise<Extract<ResearchBranches, { project: string }>> {
    const ps = await this.normalizeProjects([splitEntry(project).path], false);
    if (ps.length === 0) {
      throw new InputError('프로젝트를 지정하세요.');
    }
    const p = await this.#c.d.projects.project(ps[0]!);
    const names = [...(await this.#c.d.github.branches(p.path, search))];
    if (search === null || search === undefined || search.trim() === '') {
      const at = names.indexOf(p.defaultBranch);
      if (at >= 0) {
        names.splice(at, 1);
        names.unshift(p.defaultBranch); // 기본 브랜치를 맨 앞에
      }
    }
    return { project: p.path, defaultBranch: p.defaultBranch, branches: names };
  }

  /**
   * 대상 프로젝트 정리: 화면의 대상 프로젝트 중에서만, 경로 전체나 마지막 마디(batch)로 가리킬 수 있다.
   * 항목 뒤에 `@branch` 를 붙이면 그 브랜치를 조사한다(없으면 기본 브랜치). 돌려주는 항목은 `경로` 또는 `경로@브랜치`.
   *
   * @param checkBranch 브랜치가 원격에 있는지 GitHub 에 확인할지(접수 때 true)
   */
  async normalizeProjects(wanted: readonly (string | null | undefined)[] | null | undefined, checkBranch: boolean): Promise<string[]> {
    const { projects, github } = this.#c.d;
    const allowed = projects.projects();
    const out: string[] = [];
    for (const w of wanted ?? []) {
      const entry = splitEntry(w);
      const key = entry.path;
      let branch = entry.branch;
      if (key === '') {
        continue;
      }
      let hit = allowed.find((a) => a.toLowerCase() === key.toLowerCase()) ?? null;
      if (hit === null) {
        const tails = allowed.filter((a) => a.slice(a.lastIndexOf('/') + 1).toLowerCase() === key.toLowerCase());
        if (tails.length === 1) {
          hit = tails[0]!;
        } else if (tails.length > 1) {
          throw new InputError(`'${key}' 에 해당하는 프로젝트가 여러 개입니다: [${tails.join(', ')}] — 전체 경로로 지정하세요.`);
        }
      }
      if (hit === null) {
        throw new InputError(
          `'${key}' 는 대상 프로젝트가 아닙니다. 관리 페이지 '대상 프로젝트' 에 먼저 등록하세요: [${allowed.join(', ')}]`,
        );
      }
      if (branch !== null && checkBranch) {
        const p = await projects.project(hit);
        if (branch === p.defaultBranch) {
          branch = null; // 기본 브랜치는 표기를 생략해 하나로 맞춘다
        } else if (!(await github.branchExists(p.path, branch))) {
          throw new InputError(`'${hit}' 에 '${branch}' 브랜치가 없습니다.`);
        }
      }
      // 같은 프로젝트의 다른 브랜치를 함께 넣는 것은 허용한다(브랜치 간 비교 질의). 완전히 같은 항목만 한 번으로.
      const item = branch === null ? hit : `${hit}@${branch}`;
      if (!out.includes(item)) {
        out.push(item);
      }
    }
    return out;
  }

  /** 화면이 올린 이미지를 임시 보관하고 이름을 돌려준다(접수 때 그 이름을 함께 보낸다). */
  stageAttachment(data: Uint8Array | null | undefined): string {
    if (!this.#c.enabled) {
      throw new InputError('질의 워크플로우가 비활성 상태입니다.');
    }
    return this.#c.d.attachments.stage(data);
  }

  attachmentFile(jobId: number, name: string): string | null {
    return this.#c.d.attachments.file(jobId, name);
  }

  /**
   * 첨부 이미지 정리: 스레드가 끝나고(진행 중인 항목 없음, 마지막 항목의 종료 기준) `RESEARCH_ATTACHMENT_KEEP_DAYS` 일이 지난 질의의
   * 이미지 파일을 지운다. 후속 질문을 하면 기준 시각이 그만큼 밀린다. 질문·결과 문서는 그대로 두고 파일과 첨부 표시만 없앤다.
   * 돌려주는 값: 지운 질의 수.
   */
  sweepAttachments(): number {
    const { config, attachments, jobs } = this.#c.d;
    const days = config.attachmentKeepDays;
    if (!this.#c.enabled || days <= 0) {
      return 0;
    }
    const cutoff = this.#c.now() - days * 24 * 60 * 60 * 1000;
    let removed = 0;
    for (const id of attachments.jobIds()) {
      try {
        const j = jobs.find(id);
        let expired: boolean;
        if (j === null) {
          expired = attachments.folderTime(id) < cutoff; // 기록이 없는 폴더: 폴더 나이로
        } else {
          const doneAt = jobs.threadDoneAt(j.rootId);
          expired = doneAt !== null && doneAt.getTime() < cutoff;
        }
        if (expired && attachments.delete(id)) {
          removed++;
          if (j !== null) {
            jobs.setAttachments(id, null);
          }
        }
      } catch (e) {
        log.warn(`질의 #${id} 첨부 정리 실패(다음 주기에 다시): ${String(e)}`);
      }
    }
    if (removed > 0) {
      log.info(`리서치 첨부 이미지 정리: ${removed}건(스레드 종료 후 ${days}일 경과)`);
    }
    return removed;
  }
}
