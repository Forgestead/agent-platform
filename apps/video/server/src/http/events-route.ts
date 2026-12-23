import { sseResponse } from '@forgestead/agent-core/http/sse.ts';
import { queueView } from '@forgestead/agent-core/jobs/views.ts';
import type { Hono } from 'hono';

import type { ServerEvent } from '../api/types.ts';
import type { Services } from '../boot/services.ts';
import { eventView, jobView } from '../jobs/views.ts';

/** 실시간 이벤트(`/api/events`, SSE 하나: 작업, 활동, 줄, 기록, 플랫폼 관리). */
export function eventsRoute(s: Services): (app: Hono) => void {
  return (app) => {
    // 실시간 이벤트. 이벤트 이름은 메시지의 type(job, activity, queue, record, maintain)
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
        const offMaintain = s.maintain.changes.subscribe((change) => send({ type: 'maintain', change }));
        // 첫 조각을 바로 보낸다: 응답 머리는 첫 조각과 함께 나가므로, 이게 없으면 브라우저는 다음 이벤트까지 「연결 중」에 머문다.
        // 지금 줄 상태라 화면이 처음 그릴 값으로도 쓴다.
        send({ type: 'queue', status: queueView(s.queue.status()) });
        return () => {
          offJobs();
          offRecords();
          offMaintain();
        };
      }),
    );
  };
}
