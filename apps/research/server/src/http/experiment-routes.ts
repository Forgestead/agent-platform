import { statSync } from 'node:fs';
import { basename, extname } from 'node:path';

import { contentDisposition } from '@forgestead/agent-core/http/download-name.ts';
import { pathId } from '@forgestead/agent-core/http/params.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Hono } from 'hono';

import { type Verdict, VERDICTS } from '../api/research.ts';
import type { CsvChartView, CsvView, ExperimentDetailView, TextView } from '../api/views.ts';
import type { Services } from '../boot/services.ts';
import { commandTimeline } from '../experiment/commands.ts';
import { csvChart } from '../experiment/csv-chart.ts';
import { contentTypeOf, csvPreview, listExperimentFiles, projectFile, textPreview } from '../experiment/files.ts';
import { experimentDir } from '../experiment/plan-md.ts';
import { jsonBody, text } from './body.ts';
import { experimentView, jobView } from './views.ts';

/** 실험(목록, 상세, 새 실험, 승인, 피드백, 판정, 버리기)과 프로젝트 파일 내려주기, 글, CSV 미리보기. */
export function experimentRoutes(app: Hono, s: Services): void {
  app.get('/api/projects/:id/experiments', (c) => c.json(s.experiments.list(pathId(c.req.param('id'))).map(experimentView)));

  /** 「새 실험」: 아이디어로 계획 작업(`EXP_PLAN`)을 접수한다. */
  app.post('/api/projects/:id/experiments', async (c) => {
    const id = pathId(c.req.param('id'));
    return c.json(jobView(s.jobs.plan(id, text(await jsonBody(c), 'idea'))), 202);
  });

  app.get('/api/experiments/:id', (c) => {
    const exp = s.experiments.get(pathId(c.req.param('id')));
    const root = s.projects.get(exp.projectId).root;
    const runJob = exp.runJobId === null ? null : s.jobs.store.find(exp.runJobId);
    return c.json<ExperimentDetailView>({
      experiment: experimentView(exp),
      commands: runJob === null ? [] : commandTimeline(s.jobs.allEvents(runJob.id)),
      files: listExperimentFiles(root, experimentDir(exp)),
      runJob: runJob === null ? null : jobView(runJob),
      runBlocked: s.experiments.runBlockedReason(),
    });
  });

  /** 승인: `PLANNED` -> `APPROVED` -> 실행 작업 접수. Windows 면 400 과 이유. */
  app.post('/api/experiments/:id/approve', (c) => c.json(jobView(s.jobs.approve(pathId(c.req.param('id')))), 202));

  /** 독립 검증을 다시 부른다(실행이 끝나면 저절로 한 번 돈다). */
  app.post('/api/experiments/:id/verify', (c) => c.json(jobView(s.jobs.verifyExperiment(pathId(c.req.param('id')))), 202));

  /** 피드백: 같은 세션으로 계획을 다시 접수한다. */
  app.post('/api/experiments/:id/feedback', async (c) => {
    const id = pathId(c.req.param('id'));
    return c.json(jobView(s.jobs.replan(id, text(await jsonBody(c), 'text'))), 202);
  });

  /** 사람이 가설 판정을 고친다(끝난 실험만). `result.md` 도 다시 쓴다. */
  app.post('/api/experiments/:id/verdict', async (c) => {
    const id = pathId(c.req.param('id'));
    const verdict = text(await jsonBody(c), 'verdict');
    if (!(VERDICTS as readonly string[]).includes(verdict)) {
      throw new InputError(`판정은 ${VERDICTS.join(', ')} 중 하나입니다.`);
    }
    return c.json(experimentView(s.experiments.setVerdict(id, verdict as Verdict)));
  });

  /** 내 메모: 빈 글이면 지운다. */
  app.put('/api/experiments/:id/memo', async (c) => {
    const id = pathId(c.req.param('id'));
    return c.json(experimentView(s.experiments.setMemo(id, text(await jsonBody(c), 'memo'))));
  });

  app.post('/api/experiments/:id/discard', (c) => c.json(experimentView(s.experiments.discard(pathId(c.req.param('id'))))));

  /**
   * 프로젝트 폴더의 파일 하나(그림, PDF, 결과 파일). 실제 경로가 폴더 안일 때만.
   * 내용 추측을 끄고(nosniff), SVG 는 스크립트를 못 돌리게 CSP sandbox 를 건다. 그 밖의 알 수 없는 형식은 내려받기로.
   */
  app.get('/api/projects/:id/file', (c) => {
    const root = s.projects.requireFolder(pathId(c.req.param('id'))).root;
    const file = projectFile(root, c.req.query('path') ?? '');
    const type = contentTypeOf(file);
    const download = c.req.query('download') === '1' || type === 'application/octet-stream';
    const headers = new Headers({
      'Content-Type': type,
      'Content-Length': String(statSync(file).size),
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': contentDisposition(basename(file), { type: download ? 'attachment' : 'inline' }),
    });
    if (extname(file).toLowerCase() === '.svg') {
      headers.set('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:");
    }
    return new Response(Bun.file(file), { headers });
  });

  const csvFile = (id: string, path: string): string => {
    const { root } = s.projects.requireFolder(pathId(id));
    if (extname(path).toLowerCase() !== '.csv') {
      throw new InputError('CSV 파일만 표로 봅니다.');
    }
    return projectFile(root, path);
  };
  app.get('/api/projects/:id/csv', (c) => c.json<CsvView>(csvPreview(csvFile(c.req.param('id'), c.req.query('path') ?? ''))));
  app.get('/api/projects/:id/csv-chart', (c) => c.json<CsvChartView>(csvChart(csvFile(c.req.param('id'), c.req.query('path') ?? ''))));

  app.get('/api/projects/:id/text', (c) => {
    const { root } = s.projects.requireFolder(pathId(c.req.param('id')));
    return c.json<TextView>(textPreview(projectFile(root, c.req.query('path') ?? '')));
  });
}
