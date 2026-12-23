// 임시. 틀과 같은 꼴: 서버(Bun.serve)가 플랫폼의 SSE 를 forward 로 받아 흘린다. 손님이 떠난 뒤 다음 흐름을 연다
import { connect } from 'node:net';
import { forward } from '../packages/core/src/http/loopback-forward.ts';
const [client, via, next] = process.argv.slice(2);
const say = (s: string) => console.error(`[${client} ${via} ${next}] ${s}`);
const enc = new TextEncoder();
const sse = () => new Response(new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(enc.encode('data: 1\n\n')), cancel: () => say('product cancel') }), { headers: { 'content-type': 'text/event-stream' } });
const product = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 0, fetch: () => sse() });
const relay = async () => { const r = await forward({ port: product.port!, method: 'GET', path: '/', headers: {}, body: new Uint8Array(), signal: new AbortController().signal }); return new Response(r.body, { headers: { 'content-type': 'text/event-stream' } }); };
const shell = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 0, fetch: () => (via === 'relay' ? relay() : sse()) });
const visit = async () => {
  if (client === 'fetch') { const a = new AbortController(); const r = await fetch(`http://127.0.0.1:${shell.port}/`, { signal: a.signal }); await r.body!.getReader().read(); a.abort(); }
  else await new Promise<void>((done) => { const s = connect(shell.port!, '127.0.0.1', () => s.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n')); let n = ''; s.on('data', (d) => { n += d; if (n.includes('data: 1')) { s.destroy(); done(); } }); });
};
for (let i = 0; i < 5; i += 1) { await visit(); await Bun.sleep(100); say(`left ${i}`); }
if (next === 'stop') await shell.stop(true);
for (let i = 0; i < 5; i += 1) { const r = await (await relay()).body!.getReader(); await r.read(); say(`next ${i}`); await r.cancel(); await Bun.sleep(30); }
say('OK'); process.exit(0);
