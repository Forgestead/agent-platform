import { pathId } from '@forgestead/agent-core/http/params.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { isWindows } from '@forgestead/agent-core/platform/os.ts';
import type { Hono } from 'hono';

import { type Stage, STAGES } from '../api/research.ts';
import type { ResearchMdView, SystemView } from '../api/views.ts';
import { APP_NAME } from '../app-info.ts';
import type { AppServices } from '../boot/services.ts';
import { buildOverview, labeledFinding } from '../project/overview.ts';
import type { HttpOptions } from './app.ts';
import { bool, jsonBody, optionalText, text, texts } from './body.ts';
import { jobView, todoView } from './views.ts';

const MAX_TODO = 200;

/** 시스템, 프로젝트, 현황, RESEARCH.md, 단계, 허용 도메인, 할 일, 발견. */
export function projectRoutes(app: Hono, s: AppServices, options: HttpOptions): void {
  app.get('/api/system/status', (c) =>
    c.json<SystemView>({
      name: APP_NAME,
      version: options.version,
      os: isWindows() ? 'windows' : process.platform,
      expRunBlocked: s.experiments.runBlockedReason(),
      chatRunBlocked: s.experiments.chatRunBlockedReason(),
      model: options.model,
    }),
  );

  app.get('/api/projects', (c) => c.json(s.projects.list()));

  /** 등록. `overview: true` 면 Claude 가 폴더를 읽고 RESEARCH.md 초안을 쓰는 작업을 바로 접수한다. */
  app.post('/api/projects', async (c) => {
    const body = await jsonBody(c);
    const row = s.projects.register(text(body, 'path'), optionalText(body, 'name'));
    const job = body.overview === true ? s.jobs.overview(row.id) : null;
    return c.json({ project: s.projects.view(row), job: job === null ? null : jobView(job) }, 201);
  });

  app.patch('/api/projects/:id', async (c) => {
    const id = pathId(c.req.param('id'));
    const body = await jsonBody(c);
    if (typeof body.name === 'string') {
      s.projects.rename(id, body.name);
    }
    if (body.allowedDomains !== undefined) {
      s.projects.setAllowedDomains(id, texts(body, 'allowedDomains'));
    }
    if (body.shellReadPaths !== undefined) {
      s.projects.setShellReadPaths(id, texts(body, 'shellReadPaths'));
    }
    return c.json(s.projects.view(s.projects.get(id)));
  });

  /** 등록만 지운다(폴더와 파일은 그대로). */
  app.delete('/api/projects/:id', (c) => {
    s.projects.remove(pathId(c.req.param('id')));
    return c.json({ ok: true });
  });

  app.get('/api/projects/:id/overview', (c) => c.json(buildOverview(s, s.jobs, pathId(c.req.param('id')))));

  app.get('/api/projects/:id/research-md', (c) => c.json<ResearchMdView>(s.projects.readResearchMd(pathId(c.req.param('id')))));

  app.put('/api/projects/:id/research-md', async (c) => {
    const id = pathId(c.req.param('id'));
    s.projects.writeResearchMd(id, text(await jsonBody(c), 'text'));
    return c.json<ResearchMdView>(s.projects.readResearchMd(id));
  });

  app.put('/api/projects/:id/stage', async (c) => {
    const id = pathId(c.req.param('id'));
    const stage = text(await jsonBody(c), 'stage');
    if (!(STAGES as readonly string[]).includes(stage)) {
      throw new InputError(`단계는 ${STAGES.join(', ')} 중 하나입니다.`);
    }
    s.projects.setStage(id, stage as Stage);
    return c.json(s.projects.view(s.projects.get(id)));
  });

  /** Claude 작업 접수: 개요 초안, 현황 정리. */
  app.post('/api/projects/:id/jobs/overview', (c) => c.json(jobView(s.jobs.overview(pathId(c.req.param('id')))), 202));
  app.post('/api/projects/:id/jobs/status', (c) => c.json(jobView(s.jobs.status(pathId(c.req.param('id')))), 202));

  app.get('/api/projects/:id/todos', (c) => c.json(s.records.todos(pathId(c.req.param('id'))).map(todoView)));

  app.post('/api/projects/:id/todos', async (c) => {
    const id = pathId(c.req.param('id'));
    const value = text(await jsonBody(c), 'text').trim();
    if (value === '') {
      throw new InputError('할 일을 적어 주세요.');
    }
    if (value.length > MAX_TODO) {
      throw new InputError(`할 일은 ${MAX_TODO}자까지입니다.`);
    }
    return c.json(todoView(s.records.addTodo(id, value, 'USER')), 201);
  });

  app.patch('/api/todos/:id', async (c) =>
    c.json(todoView(s.records.setTodoDone(pathId(c.req.param('id')), bool(await jsonBody(c), 'done')))),
  );

  app.delete('/api/todos/:id', (c) => {
    s.records.removeTodo(pathId(c.req.param('id')));
    return c.json({ ok: true });
  });

  app.get('/api/projects/:id/findings', (c) => {
    const id = pathId(c.req.param('id'));
    return c.json(s.records.findings(id).map((f) => labeledFinding(s, s.jobs, f)));
  });

  app.delete('/api/findings/:id', (c) => {
    s.records.removeFinding(pathId(c.req.param('id')));
    return c.json({ ok: true });
  });
}
