import { afterEach, describe, expect, test } from 'bun:test';

import type { ServerEvent } from '../src/api/types.ts';
import { tinyPdf } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';
import { client } from './support/http.ts';

let h: Harness;

afterEach(async () => {
  await h.close();
});

/** SSE 본문에서 이벤트를 읽는다. `until` 이 참이 되면 멈춘다. */
async function readEvents(res: Response, until: (events: ServerEvent[]) => boolean): Promise<ServerEvent[]> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const events: ServerEvent[] = [];
  let buffer = '';
  const deadline = Date.now() + 5000;
  while (!until(events) && Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const name = /^event: (.+)$/m.exec(block)?.[1];
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data: '))
        .map((l) => l.slice(6))
        .join('\n');
      if (name !== undefined && data !== '') {
        const event = JSON.parse(data) as ServerEvent;
        expect(event.type).toBe(name as ServerEvent['type']);
        events.push(event);
      }
    }
  }
  await reader.cancel();
  return events;
}

describe('실시간 이벤트(/api/events)', () => {
  test('기록(record)·작업(job)·활동(activity)을 한 연결로 보낸다', async () => {
    h = harness({
      start: true,
      respond: async (req, tools) => {
        const assetId = Number(/자료 #(\d+)/.exec(req.prompt)?.[1]);
        await tools.call('mcp__video__save_material_notes', { assetId, summary: '요약', keyPoints: ['핵심'], usefulSpots: [] });
        return {};
      },
    });
    const c = client(h);
    const res = await c.get('/api/events');
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const p = h.projects.create('실시간');
    h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    const events = await readEvents(
      res,
      (list) =>
        list.some((e) => e.type === 'job' && e.job.status === 'DONE') && list.some((e) => e.type === 'record' && e.change.what === 'asset'),
    );
    expect(events).toContainEqual({ type: 'record', change: { projectId: p.id, what: 'project' } });
    expect(events.some((e) => e.type === 'job' && e.job.kind === 'MATERIAL' && e.job.projectId === p.id)).toBe(true);
    expect(events.some((e) => e.type === 'activity' && e.event.kind === 'TOOL')).toBe(true);
    // 연결을 닫으면 구독도 풀린다
    await Bun.sleep(10);
    expect(h.records.size).toBe(0);
  });

  test('연결하자마자 지금 줄 상태(queue)를 첫 이벤트로 보낸다 — 브라우저가 바로 「연결됨」이 된다', async () => {
    h = harness();
    const res = await client(h).get('/api/events');
    const events = await readEvents(res, (list) => list.length > 0);
    expect(events[0]?.type).toBe('queue');
  });
});
