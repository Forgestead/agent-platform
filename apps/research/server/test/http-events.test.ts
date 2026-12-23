import { afterEach, beforeEach, expect, test } from 'bun:test';

import type { LiveMessage } from '../src/api/views.ts';
import { type HttpRig, httpRig } from './support/http.ts';

let rig: HttpRig;
beforeEach(() => {
  rig = httpRig();
});
afterEach(() => rig.close());

/** SSE 응답을 읽어 `event:` 이름과 data JSON 을 모은다. */
function collect(res: Response): {
  readonly messages: { event: string; data: LiveMessage }[];
  until(pred: (m: LiveMessage[]) => boolean): Promise<void>;
  close(): Promise<void>;
} {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const messages: { event: string; data: LiveMessage }[] = [];
  let buffer = '';
  let done = false;
  const pump = (async () => {
    while (!done) {
      const chunk = await reader.read();
      if (chunk.done) {
        return;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      let cut = buffer.indexOf('\n\n');
      while (cut >= 0) {
        const block = buffer.slice(0, cut);
        buffer = buffer.slice(cut + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = block
          .split('\n')
          .filter((l) => l.startsWith('data: '))
          .map((l) => l.slice(6))
          .join('\n');
        if (event !== undefined && data !== '') {
          messages.push({ event, data: JSON.parse(data) as LiveMessage });
        }
        cut = buffer.indexOf('\n\n');
      }
    }
  })();
  return {
    messages,
    async until(pred) {
      for (let i = 0; i < 200 && !pred(messages.map((m) => m.data)); i++) {
        await Bun.sleep(5);
      }
    },
    async close() {
      done = true;
      await reader.cancel();
      await pump.catch(() => {});
    },
  };
}

test('SSE 하나로 줄 상태, 작업 상태, 활동, 기록 변경을 보내고 끊으면 구독을 푼다', async () => {
  const p = await rig.project();
  const res = await rig.call('GET', '/api/events');
  expect(res.headers.get('content-type')).toContain('text/event-stream');
  const stream = collect(res);
  await stream.until((m) => m.length >= 1);
  expect(stream.messages[0]).toEqual({
    event: 'queue',
    data: { type: 'queue', status: { running: null, queued: 0, pausedUntil: null, pauseReason: null } },
  });
  expect(rig.s.jobs.events.size).toBeGreaterThan(1);
  expect(rig.s.recordEvents.size).toBe(1);

  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__add_todo', { text: '실시간 할 일' });
  });
  const job = await rig.json<{ id: number }>('POST', `/api/projects/${p.id}/jobs/status`, undefined, 202);
  await rig.idle();
  await stream.until((m) => m.some((x) => x.type === 'job' && x.job.status === 'DONE'));
  const data = stream.messages.map((m) => m.data);
  const statuses = data.flatMap((m) => (m.type === 'job' && m.job.id === job.id ? [m.job.status] : []));
  expect(statuses[0]).toBe('QUEUED');
  expect(statuses).toContain('RUNNING');
  expect(statuses.at(-1)).toBe('DONE');
  const tool = data.find((m) => m.type === 'activity' && m.event.kind === 'TOOL');
  expect(tool).toMatchObject({ type: 'activity', event: { jobId: job.id, kind: 'TOOL' } });
  // 실시간 활동에는 긴 본문을 싣지 않는다(조회 API 에만)
  expect(tool?.type === 'activity' && 'detail' in tool.event).toBe(false);
  expect(data).toContainEqual(expect.objectContaining({ type: 'record', projectId: p.id, kind: 'todo', jobId: job.id }));
  // 이벤트 이름은 메시지 type 과 같다
  expect(stream.messages.every((m) => m.event === m.data.type)).toBe(true);

  // 사람이 바꾼 기록도 보낸다(jobId 없음)
  await rig.json('POST', `/api/projects/${p.id}/todos`, { text: '직접' }, 201);
  await stream.until((m) => m.some((x) => x.type === 'record' && x.jobId === null));

  const before = rig.s.jobs.events.size;
  await stream.close();
  await Bun.sleep(5);
  expect(rig.s.jobs.events.size).toBe(before - 1);
  expect(rig.s.recordEvents.size).toBe(0);
});
