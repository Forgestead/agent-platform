import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { isFinished } from '@forgestead/agent-core/jobs/schema.ts';
import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { eq, like } from 'drizzle-orm';

import { CHAT_MESSAGE_MAX_CHARS, CHAT_TURNS_MAX, type ChatChange, type ChatTurn } from '../api/chat.ts';
import type { ProjectScreen } from '../api/screens.ts';
import type { JobKind } from '../api/stage-data.ts';
import type { JobStatusName } from '../api/types.ts';
import type { VideoDatabase } from '../db/open.ts';
import { setting } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import { CHAT_KIND } from '../jobs/lanes.ts';
import { activeJobsOf, scopeOf } from '../jobs/views.ts';
import type { ProjectService } from '../project/project-service.ts';

/** 채팅을 보낼 때 보고 있던 화면. */
export type ChatScreen = ProjectScreen | 'video';

export interface ChatSend {
  readonly screen?: ChatScreen | null;
  readonly episodeId?: number | null;
  readonly resumeOf?: number;
}

/** 채팅 작업의 입력(`job.input`). */
export interface ChatInput {
  readonly message: string;
  /** 보낼 때 보고 있던 화면(「3번째 장면」이 어느 장면인지 가린다). */
  readonly screen: ChatScreen | null;
  /** `video` 화면이면 보고 있던 영상. */
  readonly episodeId?: number | null;
  /** 기다리던 작업이 끝나 저절로 이어진 차례면 처음 차례의 작업 id. */
  readonly resumeOf: number | null;
}

/** 채팅 작업의 결과(`job.result`). */
export interface ChatResult {
  readonly text: string;
  readonly changes: readonly ChatChange[];
}

/** 도는 작업(`job`)이 끝나면 다시 할 차례(`chat`). */
interface Wait {
  readonly chat: number;
  readonly job: number;
}

export interface ChatDeps {
  readonly db: VideoDatabase['db'];
  readonly jobs: JobStore;
  readonly projects: ProjectService;
  readonly records: RecordEvents;
  /** 채팅 줄에 넣는다. */
  readonly submit: (kind: JobKind, scope: string, title: string, input: ChatInput) => Job;
}

const RESET_PREFIX = 'chat.reset:';
const WAIT_PREFIX = 'chat.wait:';

/**
 * 프로젝트 채팅. 차례 하나가 `CHAT` 작업 하나라 글과 답은 작업 표에 남는다(표를 더 만들지 않는다).
 * 「새 대화」의 자리와 기다리는 차례는 설정 표(`setting`)에 둔다.
 */
export class ChatService {
  constructor(private readonly deps: ChatDeps) {}

  send(projectId: number, message: string, options: ChatSend = {}): Job {
    this.deps.projects.get(projectId);
    const text = message.trim();
    if (text === '') {
      throw new InputError('메시지를 입력해 주세요.');
    }
    if ([...text].length > CHAT_MESSAGE_MAX_CHARS) {
      throw new InputError(`메시지는 ${CHAT_MESSAGE_MAX_CHARS}자까지입니다.`);
    }
    const line = [...text.replace(/\s+/g, ' ')];
    const title = `채팅: ${line.length > 60 ? `${line.slice(0, 60).join('')}…` : line.join('')}`;
    return this.deps.submit(CHAT_KIND, scopeOf(projectId), title, {
      message: text,
      screen: options.screen ?? null,
      episodeId: options.episodeId ?? null,
      resumeOf: options.resumeOf ?? null,
    });
  }

  /** 차례들(오래된 것부터). */
  turns(projectId: number): ChatTurn[] {
    this.deps.projects.get(projectId);
    return this.deps.jobs
      .list({ scope: scopeOf(projectId), kinds: [CHAT_KIND], limit: CHAT_TURNS_MAX })
      .reverse()
      .map((job) => this.turn(job));
  }

  turn(job: Job): ChatTurn {
    const input = job.input as Partial<ChatInput> | null;
    const result = job.result as Partial<ChatResult> | null;
    const wait = this.waits(Number(job.scope)).find((w) => w.chat === job.id);
    const target = wait === undefined ? null : this.deps.jobs.find(wait.job);
    return {
      jobId: job.id,
      message: input?.message ?? '',
      status: job.status as JobStatusName,
      answer: result?.text ?? null,
      error: job.error,
      createdAt: job.createdAt.getTime(),
      finishedAt: job.finishedAt?.getTime() ?? null,
      sessionId: job.sessionId,
      changes: result?.changes ?? [],
      waitingFor: target === null ? null : { jobId: target.id, title: target.title },
      resumeOf: input?.resumeOf ?? null,
    };
  }

  /** 이어 쓸 채팅 세션: 「새 대화」 뒤의 가장 최근 것. */
  session(projectId: number, exceptJobId: number): string | null {
    const after = Number(this.read(RESET_PREFIX, projectId) ?? 0);
    return (
      this.deps.jobs
        .list({ scope: scopeOf(projectId), kinds: [CHAT_KIND] })
        .find((j) => j.id > after && j.id !== exceptJobId && j.sessionId !== null)?.sessionId ?? null
    );
  }

  /** 새 대화: 다음 글부터 새 세션이다. 기다리던 차례도 그만둔다. */
  reset(projectId: number): void {
    this.deps.projects.get(projectId);
    const last = this.deps.jobs.list({ scope: scopeOf(projectId), kinds: [CHAT_KIND], limit: 1 })[0];
    this.write(RESET_PREFIX, projectId, String(last?.id ?? 0));
    this.setWaits(projectId, []);
  }

  /** 이 차례를 `jobId` 작업이 끝난 뒤 다시 한다. 그 작업은 이 프로젝트에서 줄에 있거나 도는 것이어야 한다. */
  waitFor(projectId: number, chatJobId: number, jobId: number): Job {
    const active = activeJobsOf(this.deps.jobs, projectId).filter((j) => j.kind !== CHAT_KIND);
    const target = active.find((j) => j.id === jobId);
    if (target === undefined) {
      const list = active.map((j) => `#${j.id} ${j.title}`).join(', ');
      throw new InputError(
        `작업 #${jobId}은 지금 돌고 있지 않습니다. ${list === '' ? '실행 중인 작업이 없으니 바로 수정하세요.' : `실행 중인 작업: ${list}.`}`,
      );
    }
    this.setWaits(projectId, [...this.waits(projectId).filter((w) => w.chat !== chatJobId), { chat: chatJobId, job: jobId }]);
    return target;
  }

  cancelWait(projectId: number, chatJobId: number): void {
    this.deps.projects.get(projectId);
    const waits = this.waits(projectId);
    if (!waits.some((w) => w.chat === chatJobId)) {
      throw new NotFoundError('기다리는 채팅이 아닙니다.');
    }
    this.setWaits(
      projectId,
      waits.filter((w) => w.chat !== chatJobId),
    );
  }

  /** 작업이 끝났다: 그것을 기다리던 차례를 다시 넣는다. 사람이 멈춘 작업이면(프로젝트를 지울 때도) 기다림만 지운다. */
  jobFinished(job: Job): void {
    if (job.kind === CHAT_KIND) {
      return;
    }
    const projectId = Number(job.scope);
    const waits = this.waits(projectId);
    const ready = waits.filter((w) => w.job === job.id);
    if (ready.length === 0) {
      return;
    }
    this.setWaits(
      projectId,
      waits.filter((w) => w.job !== job.id),
    );
    if (job.status === 'ABORTED') {
      return;
    }
    for (const wait of ready) {
      const input = this.deps.jobs.find(wait.chat)?.input as ChatInput | undefined;
      if (input !== undefined) {
        this.send(projectId, input.message, {
          screen: input.screen,
          episodeId: input.episodeId ?? null,
          resumeOf: input.resumeOf ?? wait.chat,
        });
      }
    }
  }

  /** 기동: 앞 프로세스에서 끝난(끊긴) 작업을 기다리던 차례를 이어 간다. */
  recover(): void {
    for (const row of this.deps.db
      .select()
      .from(setting)
      .where(like(setting.key, `${WAIT_PREFIX}%`))
      .all()) {
      for (const wait of JSON.parse(row.value) as Wait[]) {
        const job = this.deps.jobs.find(wait.job);
        if (job !== null && isFinished(job.status)) {
          this.jobFinished(job);
        }
      }
    }
  }

  private waits(projectId: number): Wait[] {
    const value = this.read(WAIT_PREFIX, projectId);
    return value === null ? [] : (JSON.parse(value) as Wait[]);
  }

  private setWaits(projectId: number, waits: readonly Wait[]): void {
    this.write(WAIT_PREFIX, projectId, waits.length === 0 ? null : JSON.stringify(waits));
    this.deps.records.publish({ projectId, what: 'chat' });
  }

  private read(prefix: string, projectId: number): string | null {
    return (
      this.deps.db
        .select()
        .from(setting)
        .where(eq(setting.key, `${prefix}${projectId}`))
        .get()?.value ?? null
    );
  }

  private write(prefix: string, projectId: number, value: string | null): void {
    const key = `${prefix}${projectId}`;
    if (value === null) {
      this.deps.db.delete(setting).where(eq(setting.key, key)).run();
    } else {
      this.deps.db.insert(setting).values({ key, value }).onConflictDoUpdate({ target: setting.key, set: { value } }).run();
    }
  }
}
