import { sseResponse } from '@forgestead/agent-core/http/sse.ts';
import { queueView } from '@forgestead/agent-core/jobs/views.ts';
import type { Hono } from 'hono';

import type { LiveMessage } from '../api/views.ts';
import type { Services } from '../boot/services.ts';
import { eventView, jobView } from './views.ts';

/**
 * 실시간 알림 하나(`/api/events`, SSE): 작업 상태(`job`), 활동(`activity`), 줄(`queue`), 기록 변경(`record`),
 * 플랫폼 관리(`maintain`).
 * 이벤트 이름이 메시지의 `type` 이고 data 는 메시지 JSON 이다. 연결하자마자 줄 상태를 한 번 보낸다.
 */
export function eventsRoute(app: Hono, s: Services): void {
  app.get('/api/events', () =>
    sseResponse((channel) => {
      const send = (m: LiveMessage) => channel.send(m.type, JSON.stringify(m));
      send({ type: 'queue', status: queueView(s.jobs.queue.status()) });
      const offJobs = s.jobs.events.subscribe((m) => {
        if (m.type === 'job') {
          send({ type: 'job', job: jobView(m.job) });
        } else if (m.type === 'activity') {
          send({ type: 'activity', event: eventView(m.event, false) });
        } else {
          send({ type: 'queue', status: queueView(m.status) });
        }
      });
      const offRecords = s.recordEvents.subscribe((change) => send(change));
      const offMaintain = s.maintain.changes.subscribe((change) => send({ type: 'maintain', change }));
      return () => {
        offJobs();
        offRecords();
        offMaintain();
      };
    }),
  );
}
