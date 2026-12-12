import { Params, pathId } from '@forgestead/agent-core/http/params.ts';
import { sseResponse } from '@forgestead/agent-core/http/sse.ts';
import type { Hono } from 'hono';

import type { JobDetail, ServerEvent, SystemStatus } from '../api/types.ts';
import type { Services } from '../boot/services.ts';
import { NotFoundError } from '../errors.ts';
import { eventView, jobView, queueView, scopeOf } from '../jobs/views.ts';
import { BRIEF_MAX_BYTES, MATERIAL_MAX_BYTES } from '../upload/check.ts';
import { UPLOAD_MAX_BYTES } from './respond.ts';

/** 상태, 작업 줄, 실시간 이벤트(SSE 하나: 작업·활동·줄·기록). */
export function jobRoutes(s: Services): (app: Hono) => void {
  return (app) => {
    app.get('/api/system/status', (c) => {
      const body: SystemStatus = {
        version: s.config.version,
        home: s.config.home,
        model: s.config.model,
        effort: s.config.effort,
        queue: queueView(s.queue.status()),
        limits: { materialMaxBytes: MATERIAL_MAX_BYTES, uploadMaxBytes: UPLOAD_MAX_BYTES, briefMaxBytes: BRIEF_MAX_BYTES },
      };
      return c.json(body);
    });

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

    // 실시간 이벤트. 이벤트 이름은 메시지의 type(job·activity·queue·record)
    app.get('/api/events', () =>
      sseResponse((channel) => {
        const send = (event: ServerEvent) => channel.send(event.type, JSON.stringify(event));
        const offJobs = s.jobEvents.subscribe((m) => {
          if (m.type === 'job') {
            send({ type: 'job', job: jobView(m.job) });
          } else if (m.type === 'activity') {
            send({ type: 'activity', event: eventView(m.event) });
          } else {
            send({ type: 'queue', status: queueView(m.status) });
          }
        });
        const offRecords = s.records.subscribe((change) => send({ type: 'record', change }));
        // 첫 조각을 바로 보낸다: 응답 머리는 첫 조각과 함께 나가므로, 이게 없으면 브라우저는 다음 이벤트까지 「연결 중」에 머문다.
        // 지금 줄 상태라 화면이 처음 그릴 값으로도 쓴다.
        send({ type: 'queue', status: queueView(s.queue.status()) });
        return () => {
          offJobs();
          offRecords();
        };
      }),
    );
  };
}
