import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { proofOf } from '@forgestead/agent-core/platform/peer-proof.ts';
import { MANIFEST_PATH } from '@forgestead/contract/manifest.ts';

/** 받은 요청의 기록 */
export interface Seen {
  readonly method: string;
  readonly path: string;
  readonly host: string | null;
  readonly origin: string | null;
  readonly cookie: string | null;
  readonly body: string;
}

/**
 * 시험용 제품: 127.0.0.1 의 빈 포트에 뜨고, 알림 파일을 임시 알림 폴더에 쓴다(증명 표시 포함).
 * `/api/platforms/self` 는 core 제품처럼 증명을 붙여 답한다.
 */
export class FakeProduct {
  readonly runDir: string;
  readonly seen: Seen[] = [];
  readonly server: ReturnType<typeof Bun.serve>;
  readonly token = 'ab'.repeat(16);
  /** `/api/agent/overview` 의 답(dev 현황). null 이면 다른 경로처럼 답한다 */
  overview: unknown = null;
  /** 경로(쿼리 포함)별 JSON 답(research, video 목록) */
  readonly answers = new Map<string, unknown>();
  /** 소개서. null 이면 약속을 모르는 옛 판처럼 404 */
  manifest: object | null = {
    contract: 1,
    name: 'x',
    label: 'x',
    version: '9.9.9',
    icon: 'M4 6h16',
    home: '/',
    phone: { block: ['/api/system/**'], allow: ['/api/system/ping'] },
  };
  /** SSE 를 끝내지 않고 열어 둔다 */
  sseOpen = 0;

  constructor(readonly id: PlatformId = 'dev') {
    this.runDir = mkdtempSync(join(tmpdir(), 'hub-run-'));
    this.server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      idleTimeout: 0,
      fetch: async (req) => this.#handle(req),
    });
    writeFileSync(
      join(this.runDir, `${id}.json`),
      JSON.stringify({
        id,
        url: `http://127.0.0.1:${this.port}/`,
        pid: process.pid,
        version: '9.9.9',
        token: this.token,
        proof: 'hmac-sha256',
      }),
    );
  }

  get port(): number {
    return this.server.port!;
  }

  async stop(): Promise<void> {
    await this.server.stop(true);
    rmSync(this.runDir, { recursive: true, force: true });
  }

  async #handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/api/platforms/self') {
      const nonce = url.searchParams.get('nonce') ?? '';
      return Response.json({ id: this.id, name: 'x', version: '9.9.9', proof: proofOf(this.token, this.id, this.port, nonce) });
    }
    if (url.pathname === MANIFEST_PATH) {
      return this.manifest === null ? new Response(null, { status: 404 }) : Response.json({ ...this.manifest, id: this.id });
    }
    this.seen.push({
      method: req.method,
      path: `${url.pathname}${url.search}`,
      host: req.headers.get('host'),
      origin: req.headers.get('origin'),
      cookie: req.headers.get('cookie'),
      body: await req.text(),
    });
    if (url.pathname === '/api/events') {
      this.sseOpen += 1;
      const stream = new ReadableStream<Uint8Array>({
        start: (c) => {
          c.enqueue(new TextEncoder().encode('event: hello\ndata: 1\n\n'));
        },
        cancel: () => {
          this.sseOpen -= 1;
        },
      });
      return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } });
    }
    if (url.pathname === '/api/agent/overview' && this.overview !== null) {
      return Response.json(this.overview);
    }
    const answer = this.answers.get(`${url.pathname}${url.search}`);
    if (answer !== undefined) {
      return Response.json(answer);
    }
    if (url.pathname === '/api/big') {
      return new Response('x'.repeat(200_000), { headers: { 'content-type': 'text/plain', 'set-cookie': 'a=b' } });
    }
    return Response.json({ ok: true, method: req.method }, { headers: { 'set-cookie': 'session=1' } });
  }
}
