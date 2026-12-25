import { pathId } from '@forgestead/agent-core/http/params.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { queueView } from '@forgestead/agent-core/jobs/views.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Hono } from 'hono';

import type { FlowView } from '../api/flow.ts';
import { CHAT_KINDS, CHAT_MODES, type ChatMode, JOB_KINDS, type JobKind } from '../api/research.ts';
import type { ActiveJobsView, ChatChanges, ChatTurn } from '../api/views.ts';
import type { Services } from '../boot/services.ts';
import { commandTimeline } from '../experiment/commands.ts';
import { mergeFlow } from '../harness/flow.ts';
import { taskView } from '../harness/views.ts';
import { fileEdits } from '../jobs/job-records.ts';
import { jsonBody, optionalText, text } from './body.ts';
import { eventView, jobView } from './views.ts';

export const CHAT_TURNS = 200;

/** 작업 줄(도는 것, 줄 선 것), 작업 목록과 활동, 중단, 대화. */
export function jobRoutes(app: Hono, s: Services): void {
  app.get('/api/jobs/active', (c) =>
    c.json<ActiveJobsView>({ queue: queueView(s.jobs.queue.status()), jobs: s.jobs.active().map(jobView) }),
  );

  app.get('/api/projects/:id/jobs', (c) => {
    const id = pathId(c.req.param('id'));
    const kinds = (c.req.query('kind') ?? '')
      .split(',')
      .map((k) => k.trim())
      .filter((k) => k !== '');
    const bad = kinds.filter((k) => !(JOB_KINDS as readonly string[]).includes(k));
    if (bad.length > 0) {
      throw new InputError(`없는 작업 종류입니다: ${bad.join(', ')}`);
    }
    const limit = Math.min(500, Math.max(1, Number(c.req.query('limit') ?? 100) || 100));
    return c.json(s.jobs.list(id, { ...(kinds.length === 0 ? {} : { kinds: kinds as JobKind[] }), limit }).map(jobView));
  });

  app.get('/api/jobs/:id', (c) => c.json(jobView(s.jobs.find(pathId(c.req.param('id'))))));

  /** 활동(긴 본문 포함). `after` 뒤의 것만. */
  app.get('/api/jobs/:id/events', (c) => {
    const after = Number(c.req.query('after') ?? 0);
    return c.json(
      s.jobs.activity(pathId(c.req.param('id')), Number.isSafeInteger(after) && after > 0 ? after : 0).map((e) => eventView(e, true)),
    );
  });

  /**
   * 한 작업의 「바뀐 내용」: 고친 자리(Edit 앞뒤 조각, Write 내용)와 돌린 명령의 출력 끝. 대화 답의 「바뀐 내용 보기」가
   * 펼칠 때 읽는다(대화 목록 응답을 무겁게 하지 않게 따로 둔다).
   */
  app.get('/api/jobs/:id/changes', (c) => {
    const job = s.jobs.find(pathId(c.req.param('id')));
    const projectId = Number(job.scope);
    if (!Number.isInteger(projectId)) {
      throw new InputError(`작업 ${job.id}은 프로젝트 작업이 아닙니다.`);
    }
    const events = s.jobs.allEvents(job.id);
    return c.json<ChatChanges>({ edits: fileEdits(events, s.projects.get(projectId).root), commands: commandTimeline(events) });
  });

  app.post('/api/jobs/:id/abort', (c) => c.json({ aborted: s.jobs.abort(pathId(c.req.param('id'))) }));

  /** 사용량 한도로 멈춘 작업 줄을 안내받은 시각 전에 다시 돌린다(한도가 먼저 초기화됐을 때). 한도가 그대로면 다음 작업에서 다시 멈춘다. */
  app.post('/api/jobs/resume', (c) => {
    s.jobs.queue.resume();
    return c.json(queueView(s.jobs.queue.status()));
  });

  /** 대화: 오래된 것부터. */
  app.get('/api/projects/:id/chat', (c) => {
    return c.json(chatTurns(s, pathId(c.req.param('id'))));
  });

  /** 대화 화면의 한 줄기: 대화 차례, 진행 에이전트의 글, 작업을 시각순으로. */
  app.get('/api/projects/:id/flow', (c) => {
    const id = pathId(c.req.param('id'));
    const items = mergeFlow(chatTurns(s, id), s.harnessStore.messages(id), s.harnessStore.tasks(id).map(taskView), s.handoffs.list(id));
    return c.json<FlowView>({ items });
  });

  /** 대화 한 차례. `mode`: RUN(「실행」, 기본) 또는 WEB(「웹」). */
  app.post('/api/projects/:id/chat', async (c) => {
    const id = pathId(c.req.param('id'));
    const body = await jsonBody(c);
    const job = s.jobs.chat(id, text(body, 'message'), chatMode(optionalText(body, 'mode')));
    return c.json(chatTurn(s, job, s.projects.get(id).root), 202);
  });

  /** 새 대화: 다음 글부터 대화와 진행 에이전트 가 함께 새 세션으로 시작한다. */
  app.post('/api/projects/:id/chat/reset', (c) => {
    const id = pathId(c.req.param('id'));
    s.jobs.resetChat(id);
    s.harness.resetManager(id);
    return c.json({ ok: true });
  });
}

function chatTurns(s: Services, projectId: number): ChatTurn[] {
  const { root } = s.projects.get(projectId);
  return s.jobs
    .list(projectId, { kinds: [...CHAT_KINDS], limit: CHAT_TURNS })
    .reverse()
    .map((j) => chatTurn(s, j, root));
}

function chatMode(given: string | null): ChatMode {
  if (given === null) {
    return 'RUN';
  }
  if (!(CHAT_MODES as readonly string[]).includes(given)) {
    throw new InputError(`대화 모드는 ${CHAT_MODES.join(', ')} 중 하나입니다: ${given}`);
  }
  return given as ChatMode;
}

/** 대화 한 번. `root` 는 프로젝트 폴더(고친 파일을 그 기준 상대 경로로 보인다). */
function chatTurn(s: Services, job: Job, root: string): ChatTurn {
  const input = job.input as { message?: unknown };
  const result = job.result as { text?: unknown; sessionId?: unknown } | null;
  const outcome = job.status === 'QUEUED' ? { records: {}, files: [], commands: [] } : s.jobs.outcome(job.id, root);
  return {
    jobId: job.id,
    mode: job.kind === 'CHAT_RUN' ? 'RUN' : 'WEB',
    message: typeof input.message === 'string' ? input.message : '',
    status: job.status,
    answer: typeof result?.text === 'string' ? result.text : null,
    error: job.error,
    createdAt: job.createdAt.getTime(),
    finishedAt: job.finishedAt === null ? null : job.finishedAt.getTime(),
    records: outcome.records,
    files: outcome.files,
    commands: outcome.commands,
    sessionId: typeof result?.sessionId === 'string' ? result.sessionId : null,
  };
}
