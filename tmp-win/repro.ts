// 임시: Windows 에서 SSE 중계를 끊을 때 Bun 이 죽는 자리 찾기. 병합하지 않는다
import { createServer } from 'node:net';
import { forward } from '../packages/core/src/http/loopback-forward.ts';
const [server, how, wrap] = process.argv.slice(2);
const say = (s: string) => console.error(`[${server} ${how} ${wrap}] ${s}`);
const sse = () => new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new TextEncoder().encode('event: hello\ndata: 1\n\n')), cancel: () => say('server cancel') });
let port = 0;
let stop: () => unknown = () => {};
if (server === 'bun') {
  const s = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 0, fetch: () => new Response(sse(), { headers: { 'content-type': 'text/event-stream' } }) });
  port = s.port!; stop = () => s.stop(true);
} else {
  const s = createServer((c) => { c.on('error', () => {}); c.once('data', () => c.write('HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n17\r\nevent: hello\ndata: 1\n\n\n\r\n')); });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  port = (s.address() as { port: number }).port; stop = () => s.close();
}
const ac = new AbortController();
const res = await forward({ port, method: 'GET', path: '/x', headers: {}, body: new Uint8Array(0), signal: ac.signal });
let body: ReadableStream<Uint8Array> = res.body;
if (wrap === 'wrap') {
  const inner = res.body.getReader();
  body = new Response(new ReadableStream<Uint8Array>({
    async pull(c) { try { const { value, done } = await inner.read(); if (done) c.close(); else c.enqueue(value); } catch (e) { c.error(e); } },
  })).body!;
}
const reader = body.getReader();
await reader.read(); say('first');
if (how === 'abort') ac.abort(); else if (how === 'cancel') await reader.cancel(); else setTimeout(() => ac.abort(), 200);
say('aborted');
if (how !== 'cancel') { try { await reader.read(); } catch (e) { say(`read rejects ${(e as Error).message}`); } }
await Bun.sleep(300); say('slept'); Bun.gc(true); say('gc'); await stop(); await Bun.sleep(100); say('OK');
process.exit(0);
