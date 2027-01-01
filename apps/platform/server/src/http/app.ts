import { type PlatformId, PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import { type AccessRules, checkAccess, fromPage } from '@forgestead/agent-core/http/access-control.ts';
import { errorBody, errorResponse, NotFoundError } from '@forgestead/agent-core/http/respond.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { RECEIVERS_PATH, type ReceiversView } from '@forgestead/contract/transfer.ts';
import { Hono } from 'hono';

import type { AgentStore } from '../agents/agent-store.ts';
import type { AgentsView, HarnessView } from '../api/agents.ts';
import type { PlatformsView, PlatformView } from '../api/platforms.ts';
import type { Claude } from '../claude.ts';
import type { Overview } from '../overview.ts';
import type { Pacer } from '../pace/pacer.ts';
import { parseRules } from '../pace/rules.ts';
import type { Installer } from '../platforms/installer.ts';
import type { Supervisor } from '../platforms/supervisor.ts';
import type { Search } from '../search.ts';
import { gateway } from './gateway.ts';
import { shellFile, shellPage } from './pages.ts';

export interface AppDeps {
  readonly supervisor: Supervisor;
  readonly overview: Overview;
  readonly search: Search;
  /** 그 종류를 받는 플랫폼(receivers.ts) */
  readonly receivers: (kind: string) => Promise<ReceiversView>;
  readonly pacer: Pacer;
  readonly agents: AgentStore;
  /** 에이전트가 고를 스킬과 MCP(agents/harness.ts) */
  readonly harness: () => Promise<HarnessView>;
  readonly claude: Claude;
  /** 모바일 연동의 관리 API */
  readonly mobile: Hono;
  readonly installer: Installer;
  readonly access: AccessRules;
}

/** 틀의 요청 처리기: 접근 확인, 플랫폼으로 넘기기, 틀의 API 순서로 본다. */
export function createHandler(deps: AppDeps): (req: Request) => Promise<Response> {
  const api = shellApi(deps);
  return async (req) => {
    const denied = checkAccess(req, deps.access);
    if (denied !== null) {
      return denied;
    }
    const url = new URL(req.url);
    const id = platformOf(url.pathname);
    if (id === null) {
      return api.fetch(req);
    }
    const path = url.pathname.slice(id.length + 1);
    if (path === '') {
      return new Response(null, { status: 308, headers: { Location: `/${id}/${url.search}` } });
    }
    return gateway(req, deps.supervisor.view(id), path + url.search);
  };
}

/** 주소의 첫 조각이 플랫폼이면 그 id */
export function platformOf(pathname: string): PlatformId | null {
  const first = pathname.split('/')[1];
  return PLATFORMS.find((p) => p.id === first)?.id ?? null;
}

function shellApi({ supervisor, overview, search, receivers, pacer, agents, harness, claude, mobile, installer }: AppDeps): Hono {
  const app = new Hono();
  // 켜고 끄는 일은 화면에서만 한다. 플랫폼 안에서 도는 Claude 가 curl 로 다른 플랫폼을 끄지 못하게
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'GET' && !fromPage(c.req.raw)) {
      return c.json(errorBody('이 화면에서만 요청할 수 있습니다.'), 403);
    }
    return next();
  });
  app.get('/api/platforms', (c) => c.json({ platforms: supervisor.list() } satisfies PlatformsView));
  app.get('/api/overview', async (c) => c.json(await overview.view()));
  app.get('/api/search', async (c) => c.json(await search.find(c.req.query('q') ?? '')));
  app.get(RECEIVERS_PATH, async (c) => c.json(await receivers(c.req.query('kind') ?? '')));
  app.get('/api/pace', (c) => c.json(pacer.view()));
  app.put('/api/pace', async (c) => c.json(await pacer.set(parseRules(await c.req.json().catch(() => null)))));
  app.get('/api/agents', (c) => c.json(agents.view() satisfies AgentsView));
  app.put('/api/agents', async (c) => c.json(agents.set(await c.req.json().catch(() => null)) satisfies AgentsView));
  app.get('/api/harness', async (c) => c.json(await harness()));
  app.put('/api/platforms/:id', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { enabled?: unknown } | null;
    if (typeof body?.enabled !== 'boolean') {
      throw new InputError('enabled는 true 또는 false여야 합니다.');
    }
    return c.json((await supervisor.setEnabled(idOf(c.req.param('id')), body.enabled)) satisfies PlatformView);
  });
  // 실행 파일이 스스로 확인(`--check`)할 때도 이 주소를 본다
  app.get('/api/system/status', (c) => c.json({ version: installer.view().shell.version }));
  app.get('/api/claude', async (c) => c.json(await claude.view()));
  app.post('/api/claude/check', async (c) => c.json(await claude.check()));
  app.get('/api/updates', (c) => c.json(installer.view()));
  app.post('/api/updates/check', async (c) => {
    await installer.check();
    return c.json(installer.view());
  });
  app.post('/api/platforms/:id/install', (c) => {
    installer.install(idOf(c.req.param('id')));
    return c.json(installer.view(), 202);
  });
  app.delete('/api/platforms/:id', async (c) => {
    await installer.remove(idOf(c.req.param('id')));
    return c.json(installer.view());
  });
  app.route('/api/mobile', mobile);
  for (const path of ['/', '/search', '/notices', '/mobile', '/settings']) {
    app.get(path, (c) => shellPage(c.req.raw));
  }
  // 0.22.0 에 「플랫폼」 화면을 설정으로 합쳤다. 즐겨찾기와 저장된 알림의 옛 주소를 잇는다
  app.get('/platforms', (c) => c.redirect('/settings#platforms'));
  app.get('/app/*', async (c) => (await shellFile(c.req.path, c.req.raw)) ?? c.notFound());
  app.notFound((c) => c.json(errorBody('없는 주소입니다.'), 404));
  app.onError((e, c) => errorResponse(e, c.req.method, c.req.path));
  return app;
}

function idOf(raw: string): PlatformId {
  const found = PLATFORMS.find((p) => p.id === raw);
  if (found === undefined) {
    throw new NotFoundError('없는 플랫폼입니다.');
  }
  return found.id;
}
