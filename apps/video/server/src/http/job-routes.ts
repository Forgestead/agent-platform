import { Params, pathId } from '@forgestead/agent-core/http/params.ts';
import type { Hono } from 'hono';

import type { JobDetail } from '../api/types.ts';
import type { Services } from '../boot/services.ts';
import { NotFoundError } from '../errors.ts';
import { eventView, jobView, scopeOf } from '../jobs/views.ts';

/** 작업 목록, 작업 하나와 활동, 중단. */
export function jobRoutes(s: Services): (app: Hono) => void {
  return (app) => {
    // 작업 목록(새것부터). projectId 로 좁히고, active=1 이면 줄에 있거나 도는 것만
    app.get('/api/jobs', async (c) => {
      const p = await Params.of(c.req.raw);
      const projectId = p.optionalInt('projectId');
      const jobs = s.jobs.list({
        ...(projectId === null ? {} : { scope: scopeOf(projectId) }),
        ...(p.bool('active', false) ? { statuses: ['QUEUED', 'RUNNING'] } : {}),
        limit: Math.min(Math.max(p.int('limit', 50), 1), 200),
      });
      return c.json(jobs.map(jobView));
    });

    app.get('/api/jobs/:id', (c) => {
      const job = s.jobs.find(pathId(c.req.param('id')));
      if (job === null) {
        throw new NotFoundError('작업을 찾을 수 없습니다.');
      }
      const body: JobDetail = { job: jobView(job), events: s.jobs.events(job.id).map(eventView) };
      return c.json(body);
    });

    app.post('/api/jobs/:id/abort', (c) => {
      const id = pathId(c.req.param('id'));
      if (s.jobs.find(id) === null) {
        throw new NotFoundError('작업을 찾을 수 없습니다.');
      }
      return c.json({ ok: true, aborted: s.queue.abort(id) });
    });
  };
}
