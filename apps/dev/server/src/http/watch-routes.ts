import { fromPage } from '@forgestead/agent-core/http/access-control.ts';
import { pathId } from '@forgestead/agent-core/http/params.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { parseTransfer, RECEIVE_PATH, type Received } from '@forgestead/contract/transfer.ts';
import type { Context, Hono } from 'hono';

import type { ActionResult } from '../api/common.ts';
import type { WatchOverview } from '../api/watch.ts';
import type { WatchService } from '../watch/service.ts';

/** 「현황」의 배포와 점검. 플랫폼 관리 세션은 부르지 못한다(`MAINTAIN_DENIED_APIS`). */
export function watchRoutes(service: WatchService): (app: Hono) => void {
  return (app) => {
    app.get('/api/watch', (c) => c.json(service.overview() satisfies WatchOverview));

    app.get(RECEIVE_PATH, (c) => c.json(service.receiveOptions()));
    app.post(RECEIVE_PATH, async (c) => {
      if (!fromPage(c.req.raw)) {
        return c.json({ ok: false, result: '이 화면에서만 요청할 수 있습니다.' } satisfies Received, 403);
      }
      const data = (await c.req.formData().catch(() => null))?.get('data');
      const sent = typeof data === 'string' ? parseTransfer(data) : '보낸 내용을 읽지 못했습니다.';
      try {
        if (typeof sent === 'string' || sent.kind !== 'issue') {
          throw new InputError(typeof sent === 'string' ? sent : '받을 수 없는 내용입니다.');
        }
        return c.json({ ok: true, result: await service.receive(sent), href: '/home' } satisfies Received);
      } catch (e) {
        if (e instanceof InputError) {
          return c.json({ ok: false, result: e.message } satisfies Received);
        }
        throw e;
      }
    });

    app.post('/api/watch/check', (c) =>
      refusable(c, async () => {
        await service.checkNow();
        return '확인했습니다.';
      }),
    );
    app.post('/api/watch/candidates/:id/pick', (c) => refusable(c, () => service.pick(pathId(c.req.param('id')))));
    app.post('/api/watch/candidates/:id/dismiss', (c) =>
      refusable(c, async () => {
        await service.dismiss(pathId(c.req.param('id')));
        return '후보를 닫았습니다.';
      }),
    );
  };
}

/** 받을 수 없는 요청이면 이유를 답한다. */
async function refusable(c: Context, run: () => Promise<string>): Promise<Response> {
  try {
    return c.json({ ok: true, result: await run() } satisfies ActionResult);
  } catch (e) {
    if (e instanceof InputError) {
      return c.json({ ok: false, result: e.message } satisfies ActionResult);
    }
    throw e;
  }
}
