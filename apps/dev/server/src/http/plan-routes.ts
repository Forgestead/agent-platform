import { Params, pathId } from '@forgestead/agent-core/http/params.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Context, Hono } from 'hono';

import type { ActionResult } from '../api/common.ts';
import type { PlanCreateResult, PlanList, PlanView } from '../api/plan.ts';
import type { DraftIssue } from '../plan/draft.ts';
import type { PlanService } from '../plan/service.ts';

/** 계획 화면의 API. 플랫폼 관리 세션은 부르지 못한다(`MAINTAIN_DENIED_APIS`). */
export function planRoutes(service: PlanService): (app: Hono) => void {
  return (app) => {
    app.get('/api/plans', (c) => c.json(service.list() satisfies PlanList));

    app.get('/api/plans/limits', (c) => c.json(service.limits()));

    app.post('/api/plans/limits', async (c) => {
      const body: unknown = await c.req.json().catch(() => null);
      return refusable(c, async () => {
        service.saveLimits(body);
        return { ok: true, result: '저장했습니다.' };
      });
    });

    app.get('/api/plans/:id', (c) => {
      const plan = service.view(pathId(c.req.param('id')));
      return plan === null ? c.body(null, 404) : c.json(plan satisfies PlanView);
    });

    app.post('/api/plans', async (c) => {
      const p = await Params.of(c.req.raw);
      return refusable(c, async () => {
        const id = await service.create(p.required('project'), p.required('goal'));
        return { ok: true, result: '이슈로 나누기를 요청했습니다.', id } satisfies PlanCreateResult;
      });
    });

    app.post('/api/plans/:id/issues', async (c) => {
      const issues = issuesOf(await c.req.json().catch(() => null));
      return refusable(c, async () => {
        if (issues === null) {
          throw new InputError('이슈 목록을 불러오지 못했습니다.');
        }
        await service.editIssues(pathId(c.req.param('id')), issues);
        return { ok: true, result: '이슈 목록을 저장했습니다.' };
      });
    });

    const action = (name: string, result: string, run: (id: number, p: Params) => Promise<void>): void => {
      app.post(`/api/plans/:id/${name}`, async (c) => {
        const p = await Params.of(c.req.raw);
        return refusable(c, async () => {
          await run(pathId(c.req.param('id')), p);
          return { ok: true, result };
        });
      });
    };
    action('revise', '다시 나누기를 요청했습니다.', (id, p) => service.revise(id, p.text('opinion') ?? ''));
    action('approve', '계획을 승인했습니다.', (id) => service.approve(id));
    action('pause', '계획을 일시정지했습니다.', (id) => service.pause(id));
    action('resume', '계획을 이어서 진행합니다.', (id) => service.resume(id));
    action('skip', '이슈를 건너뛰었습니다.', (id) => service.skip(id));
    action('close', '계획을 닫았습니다.', (id) => service.close(id));
  };
}

/** 받을 수 없는 입력이면 이유를 답한다. */
async function refusable(c: Context, run: () => Promise<ActionResult>): Promise<Response> {
  try {
    return c.json(await run());
  } catch (e) {
    if (e instanceof InputError) {
      return c.json({ ok: false, result: e.message } satisfies ActionResult);
    }
    throw e;
  }
}

function issuesOf(body: unknown): DraftIssue[] | null {
  const list = (body as { issues?: unknown } | null)?.issues;
  if (!Array.isArray(list)) {
    return null;
  }
  const out: DraftIssue[] = [];
  for (const i of list as unknown[]) {
    const { title, body: text } = (i ?? {}) as { title?: unknown; body?: unknown };
    if (typeof title !== 'string' || typeof text !== 'string') {
      return null;
    }
    out.push({ title, body: text });
  }
  return out;
}
