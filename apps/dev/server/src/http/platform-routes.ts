import { Params } from '@forgestead/agent-core/http/params.ts';
import type { PortHealth, TestResult } from '@forgestead/agent-core/platform/port-health.ts';
import type { Hono } from 'hono';

import type { CodingAgent } from '../agent/coding-agent.ts';
import type { PlatformInfo, PortEntry } from '../api/platform.ts';
import type { AgentModels } from '../setting/agent-settings.ts';

export interface PlatformRoutesDeps {
  readonly agent: Pick<CodingAgent, 'provider' | 'health' | 'selfTest'>;
  readonly models: () => AgentModels;
}

function entry(port: string, label: string, role: string, envKey: string | null, h: PortHealth, testHint: string): PortEntry {
  return { port, label, role, envKey, provider: h.provider, status: h.status, summary: h.summary, details: h.details, testHint };
}

/**
 * 설정 탭 「시스템」 구획의 「연동」 카드: 포트 구현체의 상태와 연결 시험. 경로·응답은 Java `PlatformController` 와 같다.
 * 상태 조회는 각 포트의 `health()`(즉시 응답)만 모으고, 실제 호출은 시험 버튼을 눌렀을 때만 한다. 구현체 전환은 화면에서 하지 않는다.
 */
export function platformRoutes(d: PlatformRoutesDeps): (app: Hono) => void {
  return (app) => {
    app.get('/api/platform', (c) => {
      const m = d.models();
      const ag = d.agent.health();
      const agentHealth: PortHealth = {
        ...ag,
        details: {
          ...ag.details,
          models: `기획 ${m.designModel}/${m.designEffort} · 개발 ${m.devModel}/${m.devEffort} · 테스트 ${m.verifyModel}/${m.verifyEffort}`,
        },
      };
      return c.json({
        ports: [entry('agent', '코딩 에이전트', '이슈 분석 · 수정 · 검증, 질의', null, agentHealth, 'CLI 실행 확인(토큰 없음)')],
        // 예전 형식(이름만)도 유지
        codingAgent: d.agent.provider,
      } satisfies PlatformInfo);
    });

    /** 연결 시험. port = agent */
    app.post('/api/platform/test', async (c) => {
      const port = (await Params.of(c.req.raw)).required('port');
      const r: TestResult = port === 'agent' ? await d.agent.selfTest() : { ok: false, message: `알 수 없는 포트: ${port}`, elapsedMs: 0 };
      return c.json({ ok: r.ok, message: r.message, elapsedMs: r.elapsedMs } satisfies TestResult);
    });
  };
}
