import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { listen } from '@forgestead/agent-core/http/listen.ts';
import { isWindows } from '@forgestead/agent-core/platform/os.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import type { PlatformUpdate, UpdatesView } from '../src/api/updates.ts';
import { platformHome } from '../src/platforms/programs.ts';
import { GitHubReleases, newer, targetOf } from '../src/platforms/releases.ts';
import { rig } from './support/rig.ts';

const FAKE = join(import.meta.dir, 'support', 'fake-platform.ts');
const TARGET = targetOf();
const REPO = '/repos/Forgestead/agent-platform/releases';

/** 진짜 실행 파일 대신 쓰는 셸 스크립트. `--check` 는 `check` 로 끝나고, 그 밖에는 시험용 플랫폼을 띄운다 */
const program = (o: { check?: number; broken?: boolean; note?: string } = {}): string => `#!/bin/sh
# ${o.note ?? ''}
if [ "$1" = --check ]; then echo '확인하는 중' >&2; exit ${o.check ?? 0}; fi
echo changed > dev-agent.db
${o.broken === true ? 'export MODE=broken' : ''}
exec '${process.execPath}' --no-env-file '${FAKE}' dev
`;

const sha = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex');

/** GitHub 릴리스를 흉내 낸다. 파일은 다른 호스트로 넘겨 준다 */
function github() {
  const files = new Map<number, string>();
  const rows: object[] = [];
  const tokens: Record<string, string | null> = {};
  const { port, server } = listen(0, (req) => {
    const url = new URL(req.url);
    const id = Number(/\/(\d+)$/.exec(url.pathname)?.[1]);
    if (url.pathname === REPO) {
      tokens.list = req.headers.get('authorization');
      return Response.json(rows);
    }
    if (url.pathname.startsWith('/storage/')) {
      tokens.storage = req.headers.get('authorization');
      return new Response(files.get(id));
    }
    return Response.redirect(`http://localhost:${port}/storage/${id}`, 302);
  });
  return {
    tokens,
    api: `http://127.0.0.1:${port}`,
    publish: (version: string, text: string, over: object = {}, asset: object = {}): void => {
      const id = files.size + 1;
      files.set(id, text);
      const digest = `sha256:${sha(text)}`;
      const file = { id, name: `dev-agent-${TARGET}`, size: Buffer.byteLength(text), digest, state: 'uploaded', ...asset };
      rows.unshift({ tag_name: `dev-v${version}`, draft: false, prerelease: false, assets: [file], ...over });
    },
    close: () => server.stop(true),
  };
}

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const x of open.splice(0).reverse()) {
    await x.close();
  }
});

/** 알림에 남은 글, 남긴 순서대로 */
const told = (r: ReturnType<typeof rig>): string[] =>
  r.notices
    .of('dev')
    .map((n) => n.title)
    .reverse();

function setup() {
  const hub = github();
  const r = rig({ real: true, releases: new GitHubReleases({ api: hub.api, token: 'secret' }) });
  open.push(hub, r);
  const home = platformHome(r.home, 'dev');
  const dev = (): PlatformUpdate => r.installer.view().platforms.find((p) => p.id === 'dev')!;
  return {
    hub,
    r,
    home,
    dev,
    install: async (): Promise<PlatformUpdate> => {
      await r.installer.check();
      expect((await r.post('/api/platforms/dev/install')).status).toBe(202);
      expect((await r.post('/api/platforms/dev/install')).status).toBe(409);
      for (let i = 0; i < 1000 && dev().job !== null; i += 1) {
        await Bun.sleep(10);
      }
      return dev();
    },
  };
}

// 실행 파일 대신 셸 스크립트를 쓰므로 Windows 에서는 돌지 않는다
describe.skipIf(isWindows())('설치와 업데이트', () => {
  test('설치하면 바로 켜지고, 올리면 껐다 켜지고, 지워도 기록은 남는다', async () => {
    const { hub, r, home, dev, install } = setup();
    hub.publish('1.0.0', program());
    expect(await install()).toMatchObject({ installed: '1.0.0', outdated: false, error: null });
    expect(r.supervisor.view('dev')).toMatchObject({ state: 'running', external: false });
    expect(hub.tokens).toEqual({ list: 'Bearer secret', storage: null });
    const { port } = r.supervisor.view('dev');

    hub.publish('1.0.10', program({ note: 'new' }));
    await r.installer.check();
    expect(dev()).toMatchObject({ outdated: true, latest: { version: '1.0.10' } });
    expect(await install()).toMatchObject({ installed: '1.0.10', outdated: false, error: null });
    expect(r.supervisor.view('dev').state).toBe('running');
    expect(r.supervisor.view('dev').port).not.toBe(port);

    writeFileSync(join(home, 'keep.txt'), 'x');
    expect((await r.call('/api/platforms/dev', { method: 'DELETE' })).status).toBe(403);
    const removed = await r.call('/api/platforms/dev', { method: 'DELETE', headers: { Origin: 'http://127.0.0.1:8700' } });
    expect(((await removed.json()) as UpdatesView).platforms[0]).toMatchObject({ installed: null });
    expect(r.supervisor.view('dev').state).toBe('missing');
    expect([existsSync(join(home, 'dev-agent')), existsSync(join(home, 'keep.txt'))]).toEqual([false, true]);
    expect(told(r)).toEqual(['개발 플랫폼 설치 완료(1.0.0)', '개발 플랫폼 업데이트 완료(1.0.10)', '개발 플랫폼 제거됨']);
  });

  test('새 버전이 켜지지 않으면 이전 버전과 DB로 되돌려 다시 켠다', async () => {
    const { hub, r, home, install } = setup();
    hub.publish('1.0.0', program({ note: 'old' }));
    await install();
    await r.supervisor.stop('dev');
    writeFileSync(join(home, 'dev-agent.db'), 'mine');
    writeFileSync(join(home, 'dev-agent'), readFileSync(join(home, 'dev-agent'), 'utf8').replace('echo changed > dev-agent.db', ''));
    await r.supervisor.start('dev');
    hub.publish('1.1.0', program({ broken: true }));
    const after = await install();
    expect(after).toMatchObject({ installed: '1.0.0', outdated: true });
    expect(after.error).toContain('이전 버전으로 되돌렸습니다');
    expect(after.error).toContain('포트가 잘못되었습니다');
    expect(told(r).at(-1)).toStartWith('개발 플랫폼 업데이트 실패: 새 버전이 실행되지 않아');
    expect(r.supervisor.view('dev').state).toBe('running');
    expect(readFileSync(join(home, 'dev-agent.db'), 'utf8')).toBe('mine');
    expect(existsSync(join(home, '.previous'))).toBe(false);
  });

  test('이 PC에서 뜨지 않거나 해시가 다르면 쓰던 판을 건드리지 않는다', async () => {
    const { hub, r, home, install } = setup();
    hub.publish('1.0.0', program());
    await install();
    const { port } = r.supervisor.view('dev');
    hub.publish('1.1.0', program({ check: 7 }));
    expect((await install()).error).toBe('받은 버전이 이 PC에서 실행되지 않습니다(종료 코드 7). 확인하는 중');
    hub.publish('1.2.0', program(), {}, { digest: `sha256:${sha('other')}` });
    expect((await install()).error).toContain('릴리스에 적힌 것과 다릅니다');
    expect(r.supervisor.view('dev')).toMatchObject({ state: 'running', port });
    expect(existsSync(join(home, '.incoming'))).toBe(false);
  });

  test('별도로 실행한 것이 켜져 있으면 설치하지 않는다', async () => {
    const { hub, r } = setup();
    hub.publish('1.0.0', program());
    await r.installer.check();
    r.spawnOutside('dev');
    await r.supervisor.open();
    await r.until('dev', 'running');
    expect((await r.post('/api/platforms/dev/install')).status).toBe(409);
  });
});

describe('릴리스 선택', () => {
  test('이 PC 용 파일이 다 올라온 가장 새 정식 릴리스만', async () => {
    const hub = github();
    open.push(hub);
    hub.publish('2.0.0', 'x');
    hub.publish('1.9.9', 'x');
    hub.publish('3.0.0', 'x', { draft: true });
    hub.publish('3.0.1', 'x', { prerelease: true });
    hub.publish('3.0.2', 'x', {}, { name: 'dev-agent-other' });
    hub.publish('3.0.3', 'x', {}, { digest: null });
    hub.publish('3.0.4', 'x', {}, { state: 'starter' });
    hub.publish('3.0.5', 'x', { tag_name: 'v3.0.5' });
    const found = await new GitHubReleases({ api: hub.api }).latest(new AbortController().signal);
    expect([...found].map(([id, r]) => [id, r.version])).toEqual([['dev', '2.0.0']]);
    hub.publish('1.1.0', 'x', { tag_name: 'platform-v1.1.0' }, { name: `agent-platform-${TARGET}` });
    const r = rig({ releases: new GitHubReleases({ api: hub.api }) });
    open.push(r);
    await r.installer.check();
    expect(r.installer.view().shell).toMatchObject({ version: '1.0.0', newer: { version: '1.1.0' } });
  });

  test('판 비교와 파일 이름', () => {
    expect([newer('1.10.0', '1.9.9'), newer('1.0.0', '1.0.0'), newer('1.9.9', '1.10.0'), newer('2.0.0', '1.9.9')]).toEqual([
      true,
      false,
      false,
      true,
    ]);
    expect([targetOf('darwin', 'arm64'), targetOf('linux', 'x64'), targetOf('win32', 'arm64')]).toEqual([
      'macos-arm64',
      'linux-x64',
      'windows-x64.exe',
    ]);
  });

  test('소스에서 실행한 틀은 설치하지 않고, 확인하지 못한 이유는 화면에 알린다', async () => {
    const r = rig();
    open.push(r);
    expect((await r.post('/api/platforms/dev/install')).status).toBe(409);
    expect(r.installer.view().managed).toBe(false);
    const { server, port } = listen(0, () => new Response(null, { status: 404 }));
    const lost = rig({ releases: new GitHubReleases({ api: `http://127.0.0.1:${port}` }) });
    open.push(lost);
    const view = (await (await lost.post('/api/updates/check')).json()) as UpdatesView;
    expect(view).toMatchObject({ managed: true, checkedAt: null });
    expect(view.problem).toContain('권한이 없습니다');
    await server.stop(true);
  });
});
