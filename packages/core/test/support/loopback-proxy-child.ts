/**
 * `test/loopback-http.test.ts` 가 프록시 환경변수를 넣어 띄우는 자식. 같은 포트를 `loopbackGet` 과 `fetch` 로 한 번씩 부르고
 * 받은 본문을 JSON 한 줄로 낸다. Bun 은 프록시 환경변수를 처음 쓸 때 읽어 두므로, 시험 프로세스 안에서 바꿔서는 볼 수 없다.
 */
import { loopbackGet } from '../../src/platform/loopback-http.ts';

const port = Number(process.argv[2]);
const direct = await loopbackGet(port, '/', new AbortController().signal);
const viaFetch = await (await fetch(`http://127.0.0.1:${port}/`)).text();
console.log(JSON.stringify({ loopback: direct.body, fetch: viaFetch }));
