import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createHandler, type Handler } from '../../src/http/app.ts';
import type { Harness } from './harness.ts';

export const BASE = 'http://127.0.0.1:8790';
export const ORIGIN = 'http://127.0.0.1:8790';

/** 정적 폴더(화면 앱 첫 문서 하나)를 만든다. */
export function staticDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'video-static-'));
  mkdirSync(join(dir, 'app'), { recursive: true });
  writeFileSync(join(dir, 'app', 'index.html'), '<!doctype html><div id="root"></div>');
  writeFileSync(join(dir, 'app', 'main.js'), 'console.log(1)');
  return dir;
}

export interface Client {
  readonly handler: Handler;
  get(path: string, headers?: Record<string, string>): Promise<Response>;
  json(method: string, path: string, body?: unknown): Promise<Response>;
  upload(path: string, files: readonly { name: string; bytes: Uint8Array | string }[]): Promise<Response>;
}

/** 화면(같은 Origin)처럼 부르는 시험 클라이언트. */
export function client(h: Harness, staticRoot: string | null = null, exit: (code: number) => void = () => {}): Client {
  const handler = createHandler({ ...h, config: { ...h.config, staticDir: staticRoot } }, exit);
  return {
    handler,
    get: (path, headers = {}) => handler(new Request(`${BASE}${path}`, { headers })),
    json: (method, path, body) =>
      handler(
        new Request(`${BASE}${path}`, {
          method,
          headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        }),
      ),
    upload: (path, files) => {
      const form = new FormData();
      for (const f of files) {
        form.append('file', new Blob([typeof f.bytes === 'string' ? f.bytes : new Uint8Array(f.bytes)]), f.name);
      }
      return handler(new Request(`${BASE}${path}`, { method: 'POST', headers: { Origin: ORIGIN }, body: form }));
    },
  };
}
