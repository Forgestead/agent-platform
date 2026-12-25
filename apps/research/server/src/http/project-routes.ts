import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { fromPage, REJECT_BODY } from '@forgestead/agent-core/http/access-control.ts';
import { contentDisposition, safeFileStem } from '@forgestead/agent-core/http/download-name.ts';
import { pathId } from '@forgestead/agent-core/http/params.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Hono } from 'hono';

import { FINDING_MAX, type Stage, STAGES } from '../api/research.ts';
import type { PickedFolderView, ResearchMdView, StudyResults } from '../api/views.ts';
import type { Services } from '../boot/services.ts';
import { carryOver, type CarryRequest, carryView, checkCarry } from '../project/next-study.ts';
import { buildOverview, labeledFinding } from '../project/overview.ts';
import { renderReport, reportStem, studyResults } from '../project/report.ts';
import { bool, jsonBody, optionalText, text, texts } from './body.ts';
import { jobView, todoView } from './views.ts';

const MAX_TODO = 200;

/** 프로젝트, 현황, RESEARCH.md, 단계, 허용 도메인, 할 일, 발견. */
export function projectRoutes(app: Hono, s: Services): void {
  app.get('/api/projects', (c) => c.json(s.projects.list()));

  /**
   * 등록. `overview: true` 면 Claude 가 폴더를 읽고 RESEARCH.md 초안을 쓰는 작업을 바로 접수한다. `setup: true` 면 「새 연구 시작하기」다:
   * 폴더가 없으면 만들고 방향 잡기를 시작한다(이미 기준 문서가 있으면 등록하지 않는다). `carry` 를 함께 주면
   * 앞 연구의 남은 질문과 문헌을 이어받는다(「다음 연구 시작」).
   */
  app.post('/api/projects', async (c) => {
    const body = await jsonBody(c);
    const setup = body.setup === true;
    const carry = setup ? carryRequest(body.carry) : null;
    if (carry !== null) {
      checkCarry(s, carry);
    }
    const row = s.projects.register(text(body, 'path'), optionalText(body, 'name'), setup);
    if (setup) {
      try {
        s.setupFlow.start(row.id);
        if (carry !== null) {
          carryOver(s, row.id, carry);
        }
      } catch (e) {
        s.projects.remove(row.id);
        throw e;
      }
    }
    const job = body.overview === true ? s.jobs.overview(row.id) : null;
    return c.json({ project: s.projects.view(row), job: job === null ? null : jobView(job) }, 201);
  });

  /**
   * 이 PC 의 폴더 선택 창(Finder, 파일 탐색기)을 띄우고 고를 때까지 기다린다. 등록은 하지 않는다. 화면이 떠나면 창을 닫는다.
   * 사람 앞에 창을 띄우는 일이라 화면에서 온 요청만 받는다(`fromPage`). 모바일은 소개서의 `/api/projects/*` 가 막는다.
   */
  app.post('/api/projects/pick-folder', async (c) => {
    if (!fromPage(c.req.raw)) {
      return c.body(REJECT_BODY, 403, { 'Content-Type': 'application/json;charset=UTF-8' });
    }
    const path = await s.pickFolder(s.projects.pickStart(), c.req.raw.signal);
    return c.json<PickedFolderView>({ path, problem: path === null ? null : s.projects.registerProblem(path) });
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

  /** 보고서(Markdown) 내보내기: Claude 호출 없이 기록에서 만든다(`project/report.ts`). */
  app.get('/api/projects/:id/report', (c) => {
    const id = pathId(c.req.param('id'));
    const project = s.projects.get(id);
    const now = new Date();
    const body = renderReport({
      project,
      references: s.references.list(id),
      comparisons: s.records.comparisons(id),
      experiments: s.experiments.list(id),
      findings: s.records.findings(id),
      todos: s.records.todos(id),
      now,
    });
    const name = `${safeFileStem(reportStem(project.name, now), 'report')}.md`;
    return new Response(body, {
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Content-Disposition': contentDisposition(name, { ascii: 'report.md' }),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  /** 다음 연구가 이어받을 수 있는 것 */
  app.get('/api/projects/:id/carry', async (c) => c.json(await carryView(s, pathId(c.req.param('id')))));

  /** 영상 플랫폼에 보낼 결과. 없어진 그림은 뺀다. */
  app.get('/api/projects/:id/results', (c) => {
    const id = pathId(c.req.param('id'));
    const project = s.projects.get(id);
    const out = studyResults({ project, experiments: s.experiments.list(id), findings: s.records.findings(id) });
    return c.json({ ...out, figures: out.figures.filter((path) => existsSync(join(project.root, path))) } satisfies StudyResults);
  });

  app.get('/api/projects/:id/todos', (c) => c.json(s.records.todos(pathId(c.req.param('id'))).map(todoView)));

  app.post('/api/projects/:id/todos', async (c) => {
    const id = pathId(c.req.param('id'));
    const value = text(await jsonBody(c), 'text').trim();
    if (value === '') {
      throw new InputError('할 일을 입력해 주세요.');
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

  /** 내 발견: 사람이 직접 적는 한 줄(출처 「직접」). */
  app.post('/api/projects/:id/findings', async (c) => {
    const id = pathId(c.req.param('id'));
    const value = text(await jsonBody(c), 'text')
      .replace(/\s+/g, ' ')
      .trim();
    if (value === '') {
      throw new InputError('발견을 입력해 주세요.');
    }
    if ([...value].length > FINDING_MAX) {
      throw new InputError(`발견은 ${FINDING_MAX}자까지입니다.`);
    }
    const row = s.records.addFinding(id, { text: value, sourceKind: 'USER', sourceId: null });
    return c.json(labeledFinding(s, s.jobs, row), 201);
  });

  app.delete('/api/findings/:id', (c) => {
    s.records.removeFinding(pathId(c.req.param('id')));
    return c.json({ ok: true });
  });
}

function carryRequest(raw: unknown): CarryRequest | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  const v = raw as Partial<Record<keyof CarryRequest, unknown>>;
  if (!Number.isInteger(v.from) || !Array.isArray(v.questions) || !v.questions.every((q) => typeof q === 'string')) {
    throw new InputError('이어받을 내용을 읽지 못했습니다.');
  }
  return { from: v.from as number, questions: v.questions, references: v.references === true };
}
