import { fromPage } from '@forgestead/agent-core/http/access-control.ts';
import { Params } from '@forgestead/agent-core/http/params.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Hono } from 'hono';

import type { ActionResult } from '../api/common.ts';
import type { Context7View, McpServerList } from '../api/settings.ts';
import type { Context7 } from '../mcp/context7.ts';
import { allowedTools } from '../mcp/mcp-server.ts';
import type { McpService } from '../mcp/mcp-service.ts';

export const CONTEXT7_PAGE_ONLY = 'Context7 설정은 화면에서만 바꿀 수 있습니다.';

/**
 * 사용자 정의 MCP 서버 등록·수정·삭제 API(설정 탭 MCP 구획). 경로·요청·응답은 Java `McpController` 와 같다.
 * 저장 즉시 다음 에이전트 실행부터 반영된다(재시작 불필요). 다른 사이트로부터의 보호는 라우터 앞의 접근 보호가 맡는다.
 */
export function mcpRoutes(mcp: McpService): (app: Hono) => void {
  return (app) => {
    /** 등록된 서버(사용 안 함 포함). 항목마다 세션에 값을 줄 수 없는 자리표시자(missingEnv — 이름만)를 덧붙인다. */
    app.get('/api/mcp-servers', (c) =>
      c.json({
        servers: mcp.list().map((s) => ({
          name: s.name,
          type: s.type,
          url: s.url,
          command: s.command,
          args: s.args,
          headers: s.headers,
          tools: s.tools,
          description: s.description,
          enabled: s.enabled,
          allowedTools: allowedTools(s),
          missingEnv: mcp.missingEnv(s),
          updatedAt: s.updatedAt.toISOString(),
        })),
      } satisfies McpServerList),
    );

    /** 등록·수정(이름이 같으면 덮어쓴다). */
    app.post('/api/mcp-servers', async (c) => {
      const params = await Params.of(c.req.raw);
      const input = {
        name: params.required('name'),
        type: params.required('type'),
        url: params.text('url'),
        command: params.text('command'),
        args: params.text('args'),
        headers: params.text('headers'),
        tools: params.text('tools'),
        description: params.text('description'),
        enabled: params.bool('enabled', true),
      };
      try {
        const saved = mcp.save(input);
        const missing = mcp.missingEnv(saved);
        return c.json({
          ok: true,
          result: `MCP 서버 '${saved.name}' 저장 — 다음 실행부터 반영${missing.length === 0 ? '' : ` (주의: .env에 [${missing.join(', ')}]가 없습니다. 추가 후 재시작)`}`,
        } satisfies ActionResult);
      } catch (e) {
        if (e instanceof InputError) {
          return c.json({ ok: false, result: e.message } satisfies ActionResult);
        }
        throw e;
      }
    });

    app.post('/api/mcp-servers/delete', async (c) => {
      const name = (await Params.of(c.req.raw)).required('name');
      const removed = mcp.delete(name);
      return c.json({ ok: removed, result: removed ? `MCP 서버 '${name}' 삭제` : `'${name}' 서버가 없습니다` } satisfies ActionResult);
    });
  };
}

/** 기본 제공 서버 Context7 의 스위치와 키. 키 값은 어느 응답에도 싣지 않고, 바꾸는 요청은 화면에서 온 것만 받는다. */
export function context7Routes(context7: Context7): (app: Hono) => void {
  return (app) => {
    app.get('/api/mcp-servers/context7', (c) => c.json(context7.view() satisfies Context7View));

    const change = (path: string, run: (params: Params) => string): void => {
      app.post(path, async (c) => {
        if (!fromPage(c.req.raw)) {
          return c.json({ ok: false, result: CONTEXT7_PAGE_ONLY } satisfies ActionResult);
        }
        const params = await Params.of(c.req.raw);
        try {
          return c.json({ ok: true, result: run(params) } satisfies ActionResult);
        } catch (e) {
          if (e instanceof InputError) {
            return c.json({ ok: false, result: e.message } satisfies ActionResult);
          }
          throw e;
        }
      });
    };
    change('/api/mcp-servers/context7/enabled', (params) => {
      const on = params.requiredBool('on');
      context7.setEnabled(on);
      return on ? 'Context7을 활성화했습니다. 다음 실행부터 사용합니다.' : 'Context7을 비활성화했습니다.';
    });
    change('/api/mcp-servers/context7/key', (params) => {
      context7.setKey(params.required('key'));
      return 'API 키를 저장했습니다. 다음 실행부터 사용합니다.';
    });
    change('/api/mcp-servers/context7/key/delete', () => {
      context7.setKey(null);
      return 'API 키를 삭제했습니다.';
    });
  };
}
