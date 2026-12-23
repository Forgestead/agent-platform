/**
 * 시험용 플랫폼. 진짜처럼 알림 파일을 쓰고 끄기, 재시작에 답한다. 틀이 자식 프로세스로 띄운다.
 * `MODE=broken` 이면 켜지 못하고, `POST /crash` 를 받으면 죽는다.
 */
import { PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import { listen } from '@forgestead/agent-core/http/listen.ts';
import { announcePlatform, peerOptionsFromEnv, selfIdentity } from '@forgestead/agent-core/platform/peers.ts';

const id = PLATFORMS.find((p) => p.id === process.argv[2])!.id;
if (process.env.MODE === 'broken') {
  console.error('\u001b[31m설정 오류\u001b[0m: 포트가 잘못되었습니다');
  process.exit(3);
}

const opts = peerOptionsFromEnv(process.env);
const self = { id, version: '1.2.3', port: 0 };
const listener = listen(0);
self.port = listener.port;
const announced = announcePlatform(self, opts);
let streams = 0;
const leave = (code: number): Response => {
  announced.close();
  setTimeout(() => process.exit(code), 20);
  return Response.json({ ok: true });
};

listener.serve(async (req) => {
  const { pathname, search, searchParams } = new URL(req.url);
  switch (pathname) {
    case '/api/platforms/self':
      return Response.json(selfIdentity(self, opts, searchParams.get('nonce') ?? undefined));
    case '/api/system/shutdown':
      return leave(0);
    case '/api/system/restart':
      return leave(10);
    case '/crash':
      return leave(1);
    case '/old':
      return new Response(null, { status: 302, headers: { Location: '/agent' } });
    case '/api/stream':
      return new Response(
        new ReadableStream({
          start: (c) => {
            streams += 1;
            c.enqueue(new TextEncoder().encode('data: 1\n\n'));
          },
          cancel: () => {
            streams -= 1;
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      );
    case '/api/streams':
      return Response.json(streams);
    case '/agent':
      return new Response(
        '<!doctype html><html><head><script src="/app/a.js"></script></head><body><a href="//x.example">x</a></body></html>',
        {
          headers: { 'Content-Type': 'text/html;charset=utf-8' },
        },
      );
    default:
      return Response.json({
        method: req.method,
        path: pathname + search,
        origin: req.headers.get('origin'),
        host: req.headers.get('host'),
        size: (await req.arrayBuffer()).byteLength,
        runMode: process.env.FORGESTEAD_RUN_MODE ?? null,
      });
  }
});
