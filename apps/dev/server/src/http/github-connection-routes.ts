import { fromPage } from '@forgestead/agent-core/http/access-control.ts';
import { Params } from '@forgestead/agent-core/http/params.ts';
import type { Hono } from 'hono';

import type { ActionResult } from '../api/common.ts';
import type { GitHubConnectionCheck, GitHubConnectionView } from '../api/settings.ts';
import type { GitHubConnection } from '../issue/connection.ts';

export const CONNECTION_PAGE_ONLY = 'GitHub 연결은 화면에서만 바꿀 수 있습니다.';

/**
 * 설정 → GitHub 연결. 바꾸는 요청은 화면에서 온 것만 받는다. 플랫폼 관리 세션의 curl 은 `MAINTAIN_DENIED_APIS` 도 막는다.
 * 토큰 값은 어느 응답에도 싣지 않는다.
 */
export function githubConnectionRoutes(connection: GitHubConnection): (app: Hono) => void {
  return (app) => {
    app.get('/api/github-connection', (c) => c.json(connection.view() satisfies GitHubConnectionView));
    app.get('/api/github-connection/check', async (c) => c.json((await connection.check()) satisfies GitHubConnectionCheck));

    const change = (path: string, run: (params: Params) => Promise<ActionResult>): void => {
      app.post(path, async (c) => {
        if (!fromPage(c.req.raw)) {
          return c.json({ ok: false, result: CONNECTION_PAGE_ONLY } satisfies ActionResult);
        }
        return c.json((await run(await Params.of(c.req.raw))) satisfies ActionResult);
      });
    };
    change('/api/github-connection', (params) => connection.connect(params.required('token')));
    change('/api/github-connection/disconnect', () => connection.disconnect());
    change('/api/github-connection/enabled', (params) => connection.setEnabled(params.requiredBool('on')));
  };
}
