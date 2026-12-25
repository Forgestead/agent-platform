import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { desc, eq, isNull } from 'drizzle-orm';

import { PROJECT_NAME_MAX_CHARS } from '../api/limits.ts';
import { JOB_KIND_LABELS, type JobKind } from '../api/stage-data.ts';
import { TOPIC_NOTE_MAX_CHARS, TOPICS_MAX, type TopicSource, type TopicView } from '../api/topic.ts';
import type { AssetService } from '../asset/asset-service.ts';
import type { VideoDatabase } from '../db/open.ts';
import { type ProjectRow, topic, type TopicRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import type { ProjectPatch, ProjectService } from '../project/project-service.ts';
import { TransitionError } from '../stage/machine.ts';
import { IDEAS_MAX } from '../tools/idea-tools.ts';

export interface TopicDeps {
  readonly db: VideoDatabase['db'];
  readonly projects: ProjectService;
  readonly assets: AssetService;
  readonly records: RecordEvents;
  readonly jobs: JobStore;
  readonly submit: (kind: JobKind, scope: string, title: string, input: IdeaJobInput) => Job;
}

/** 주제 후보 찾기의 입력. */
export interface IdeaJobInput {
  /** 사람이 적은 방향. 없으면 빈 글. */
  readonly hint: string;
}

/** 프로젝트에 속하지 않는 작업의 묶음. */
const NO_PROJECT = '0';

export interface TopicInput {
  readonly title: string;
  readonly note: string;
}

/** 후보로 만든 프로젝트에 넣는 설명의 이름. 기획과 주제 나누기가 이것을 읽는다. */
export const TOPIC_BRIEF = '주제.md';

/** 주제 후보. 프로젝트로 만든 후보는 목록에서 빠지고, 어느 프로젝트가 됐는지는 기록에 남는다. */
export class TopicService {
  constructor(private readonly deps: TopicDeps) {}

  /** 아직 고르지 않은 후보(새것부터). */
  list(): TopicRow[] {
    return this.deps.db.select().from(topic).where(isNull(topic.projectId)).orderBy(desc(topic.id)).all();
  }

  view(row: TopicRow): TopicView {
    return { id: row.id, title: row.title, note: row.note, source: row.source, createdAt: row.createdAt.getTime() };
  }

  add(input: TopicInput, source: TopicSource): TopicRow {
    const values = clean(input);
    if (this.list().length >= TOPICS_MAX) {
      throw new TransitionError(`주제 후보는 ${TOPICS_MAX}개까지 둘 수 있습니다. 쓰지 않을 후보를 삭제하세요.`);
    }
    const row = this.deps.db
      .insert(topic)
      .values({ ...values, source })
      .returning()
      .get();
    this.changed();
    return row;
  }

  update(id: number, input: TopicInput): TopicRow {
    this.open(id);
    const row = this.deps.db.update(topic).set(clean(input)).where(eq(topic.id, id)).returning().get();
    this.changed();
    return row;
  }

  remove(id: number): void {
    this.open(id);
    this.deps.db.delete(topic).where(eq(topic.id, id)).run();
    this.changed();
  }

  /** 다음 주제를 찾아 후보에 쌓게 한다. 한 번에 하나만 돈다. */
  suggest(hint: string): Job {
    if (this.deps.jobs.list({ scope: NO_PROJECT, kinds: ['IDEAS'], statuses: ['QUEUED', 'RUNNING'] }).length > 0) {
      throw new TransitionError('주제 후보를 이미 찾고 있습니다.');
    }
    if (this.list().length > TOPICS_MAX - IDEAS_MAX) {
      throw new TransitionError(`주제 후보는 ${TOPICS_MAX}개까지 둘 수 있습니다. 쓰지 않을 후보를 삭제하세요.`);
    }
    return this.deps.submit('IDEAS', NO_PROJECT, JOB_KIND_LABELS.IDEAS, { hint: hint.trim() });
  }

  /** 후보를 프로젝트로 만든다. 후보의 메모는 설명 파일로 넣어 기획이 읽게 한다. */
  start(id: number, name: string, settings: Omit<ProjectPatch, 'name'>): ProjectRow {
    const row = this.open(id);
    const project = this.deps.projects.create(name, settings);
    this.deps.db.update(topic).set({ projectId: project.id }).where(eq(topic.id, id)).run();
    this.deps.assets.writeBrief(project.id, TOPIC_BRIEF, `# ${row.title}\n${row.note === '' ? '' : `\n${row.note}\n`}`);
    this.changed();
    return project;
  }

  /** 아직 고르지 않은 후보. 이미 프로젝트가 됐으면 409. */
  private open(id: number): TopicRow {
    const row = this.deps.db.select().from(topic).where(eq(topic.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError('주제 후보를 찾을 수 없습니다.');
    }
    if (row.projectId !== null) {
      throw new TransitionError('이미 프로젝트로 만든 후보입니다.');
    }
    return row;
  }

  private changed(): void {
    this.deps.records.publish({ projectId: 0, what: 'topic' });
  }
}

function clean(input: TopicInput): TopicInput {
  const title = input.title.replace(/\s+/g, ' ').trim();
  const note = input.note.trim();
  if (title === '') {
    throw new InputError('주제를 입력하세요.');
  }
  if ([...title].length > PROJECT_NAME_MAX_CHARS) {
    throw new InputError(`주제는 ${PROJECT_NAME_MAX_CHARS}자까지입니다.`);
  }
  if ([...note].length > TOPIC_NOTE_MAX_CHARS) {
    throw new InputError(`메모는 ${TOPIC_NOTE_MAX_CHARS}자까지입니다.`);
  }
  return { title, note };
}
