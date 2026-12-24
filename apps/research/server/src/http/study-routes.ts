import { contentDisposition, safeFileStem } from '@forgestead/agent-core/http/download-name.ts';
import { pathId } from '@forgestead/agent-core/http/params.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Context, Hono, Next } from 'hono';

import type { Services } from '../boot/services.ts';
import { decisionView } from '../harness/decisions.ts';
import { monthReport } from '../harness/journal.ts';
import { jsonBody, optionalText, text } from './body.ts';

/** 닫은 연구에도 되는 변경: 다시 열기와 등록 해제. */
const OPEN_TO_CLOSED = /^\/api\/projects\/\d+(\/reopen)?$/;

/** 닫은 연구는 읽기만 한다. 주소에 연구 번호가 없는 기록(실험, 문헌, 후보, 할 일, 발견)은 그 기록의 연구를 본다. */
export function closedGuard(app: Hono, s: Services): void {
  const guard = (owner: (id: number) => number) => async (c: Context, next: Next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const path = new URL(c.req.url).pathname;
      const allowed = OPEN_TO_CLOSED.test(path) && (c.req.method === 'DELETE' || path.endsWith('/reopen'));
      const id = Number(c.req.param('id'));
      if (!allowed && Number.isInteger(id)) {
        s.projects.requireOpen(owner(id));
      }
    }
    await next();
  };
  app.use(
    '/api/projects/:id/*',
    guard((id) => id),
  );
  app.use(
    '/api/experiments/:id/*',
    guard((id) => s.experiments.get(id).projectId),
  );
  app.use(
    '/api/references/:id/*',
    guard((id) => s.references.get(id).projectId),
  );
  app.use(
    '/api/candidates/:id/*',
    guard((id) => s.candidates.get(id).projectId),
  );
  app.use(
    '/api/todos/:id/*',
    guard((id) => s.records.todo(id).projectId),
  );
  app.use(
    '/api/findings/:id/*',
    guard((id) => s.records.finding(id).projectId),
  );
}

/** 연구의 긴 흐름: 닫기와 다시 열기, 지난번 이후, 진행 점검, 관문의 확인 자료. */
export function studyRoutes(app: Hono, s: Services): void {
  app.post('/api/projects/:id/close', async (c) => {
    const id = pathId(c.req.param('id'));
    const body = await jsonBody(c);
    s.closing.close(id, text(body, 'as'), optionalText(body, 'note') ?? '');
    return c.json(s.projects.view(s.projects.get(id)));
  });
  app.post('/api/projects/:id/reopen', (c) => {
    const id = pathId(c.req.param('id'));
    s.closing.reopen(id);
    return c.json(s.projects.view(s.projects.get(id)));
  });

  app.post('/api/projects/:id/harness/visit', async (c) => c.json({ recap: await s.recap.visit(pathId(c.req.param('id'))) }));
  app.post('/api/projects/:id/harness/visit/done', async (c) => {
    await s.recap.done(pathId(c.req.param('id')));
    return c.json({ ok: true });
  });

  app.get('/api/projects/:id/harness/audits', (c) => c.json(s.harness.audits.list(pathId(c.req.param('id')))));
  app.post('/api/projects/:id/harness/audits', async (c) => c.json(await s.harness.audits.start(pathId(c.req.param('id'))), 202));

  // 결정 기록, 연구 지도, 일지, 시도
  app.get('/api/projects/:id/harness/decisions', (c) => c.json(s.decisions.list(pathId(c.req.param('id'))).map(decisionView)));
  app.get('/api/projects/:id/harness/map', async (c) => c.json(await s.memory.map(pathId(c.req.param('id')))));
  app.get('/api/projects/:id/harness/attempts', async (c) => c.json(await s.memory.attempts(pathId(c.req.param('id')))));
  const month = (c: Context) => {
    const value = c.req.query('month') ?? null;
    if (value !== null && !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
      throw new InputError('month는 2026-12 꼴로 주세요.');
    }
    return value;
  };
  app.get('/api/projects/:id/harness/journal', async (c) => c.json(await s.memory.journal(pathId(c.req.param('id')), month(c))));
  app.get('/api/projects/:id/harness/journal.md', async (c) => {
    const id = pathId(c.req.param('id'));
    const view = await s.memory.journal(id, month(c));
    const { name } = s.projects.get(id);
    return c.body(monthReport(name, view), 200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': contentDisposition(`${safeFileStem(name, '연구')}-${view.summary.month}-요약.md`, {
        ascii: `${view.summary.month}.md`,
      }),
    });
  });

  app.get('/api/system/backup', (c) => c.json(s.backup.view()));
  app.post('/api/system/backup', (c) => c.json(s.backup.run()));

  const approval = (c: Context) => {
    const row = s.harnessStore.approval(pathId(c.req.param('approvalId')));
    if (row.projectId !== pathId(c.req.param('id'))) {
      throw new InputError('이 프로젝트의 승인 요청이 아닙니다.');
    }
    return row;
  };
  app.get('/api/projects/:id/harness/approvals/:approvalId/checks', (c) => c.json(s.harness.audits.checks(approval(c))));
  app.post('/api/projects/:id/harness/approvals/:approvalId/brief', (c) => {
    s.harness.audits.prepare(approval(c));
    return c.json({ ok: true }, 202);
  });
}
