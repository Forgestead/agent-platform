import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { listen } from '@forgestead/agent-core/http/listen.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { fakeRunner } from '@forgestead/agent-core/testing/fake-claude.ts';

import { createServices, type Services } from '../src/boot/services.ts';
import { loadConfig } from '../src/config/config.ts';
import { openVideoDatabase } from '../src/db/open.ts';
import { createHandler } from '../src/http/app.ts';
import { demoChat } from './demo-chat.ts';
import { demoResponder } from './demo-claude.ts';
import { demoGoogle, demoLecture, seedLecture } from './demo-lecture.ts';
import { demoPeers } from './demo-peers.ts';
import { seedDemo } from './demo-seed.ts';

/**
 * 시연 서버(`bun run demo`): 임시 홈(끝나면 지운다)에서 실제 화면·API·작업 줄을 띄우고, Claude 자리는 가짜(`demo-claude.ts`)가 맡는다.
 * 예시 프로젝트 하나(`demo-seed.ts`)로 시작한다. 토큰을 쓰지 않는다. 다른 플랫폼 찾기는 끈다(`demo-peers.ts`).
 * 포트는 `VIDEO_AGENT_PORT`(기본 8790) — 실제 서버와 같은 포트이니 함께 띄우지 않는다.
 */
const home = mkdtempSync(join(tmpdir(), 'video-demo-'));
const loaded = loadConfig(process.env, new Map(), home);
// 유튜브는 가짜 Google 이 받는다(실제 계정에 올리지 않는다)
const config = {
  ...loaded,
  peers: demoPeers(process.env, home),
  youtube: loaded.youtube ?? { clientId: 'demo.apps.googleusercontent.com', clientSecret: 'demo' },
};
const database = openVideoDatabase(home);
let services: Services | null = null;
const talk = demoResponder(() => services!);
const runner = fakeRunner(
  async (req, tools) => (await demoChat(services!, req, tools)) ?? (await demoLecture(services!, req, tools)) ?? talk(req, tools),
);
services = createServices(config, database, { runClaude: runner.run, fetch: demoGoogle().fetch });
const listener = listen(config.port);
// 작업 줄을 돌리기 전에 넣는다: 첫 자료 분석이 코멘트까지 보고 돈다
if (process.env.VIDEO_AGENT_DEMO_SEED !== '0') {
  seedDemo(services);
  await seedLecture(services);
}
services.start();
listener.serve(createHandler({ ...services, config: { ...services.config, port: listener.port } }, () => void stop()));
log.info(`시연 서버(가짜 Claude): http://127.0.0.1:${listener.port}/ (임시 홈 ${home})`);

const stop = async () => {
  await services?.stop();
  listener.server.stop(true);
  database.close();
  rmSync(home, { recursive: true, force: true });
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
