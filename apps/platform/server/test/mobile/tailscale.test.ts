import { isWindows } from '@forgestead/agent-core/platform/os.ts';
import { describe, expect, test } from 'bun:test';

import { Tailscale } from '../../src/mobile/tailscale.ts';
import { type CommandOutput, runCommand, type RunTailscale } from '../../src/mobile/tailscale-cli.ts';

const PORT = 8801;
const RUNNING = { BackendState: 'Running', Self: { DNSName: 'my-mac.tail1234.ts.net.' } };

const connectTailscale = (exec: RunTailscale | null, port: number) => new Tailscale(() => exec, port).connect();

function cli(answers: { status?: unknown; serving?: unknown; serve?: CommandOutput }) {
  const calls: string[] = [];
  return {
    calls,
    exec: (args: readonly string[]): Promise<CommandOutput> => {
      const line = args.join(' ');
      calls.push(line);
      if (line === 'status --json') {
        return Promise.resolve({ code: 0, text: JSON.stringify(answers.status ?? RUNNING) });
      }
      if (line === 'serve status --json') {
        return Promise.resolve({ code: 0, text: JSON.stringify(answers.serving ?? {}) });
      }
      return Promise.resolve(answers.serve ?? { code: 0, text: '' });
    },
  };
}

describe('Tailscale 로 연결', () => {
  test('내 테일넷의 HTTPS 443 을 폰이 붙는 문에 잇고 주소를 돌려준다', async () => {
    const t = cli({});
    expect(await connectTailscale(t.exec, PORT)).toMatchObject({ ok: true, publicUrl: 'https://my-mac.tail1234.ts.net' });
    expect(t.calls.at(-1)).toBe('serve --bg --yes --https=443 http://127.0.0.1:8801');
  });

  test('443 을 다른 서비스가 쓰면 덮지 않고 다음 포트를 쓴다', async () => {
    const t = cli({
      serving: {
        TCP: { 443: { HTTPS: true } },
        Web: { 'my-mac.tail1234.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } },
      },
    });
    expect(await connectTailscale(t.exec, PORT)).toMatchObject({ ok: true, publicUrl: 'https://my-mac.tail1234.ts.net:8443' });
    expect(t.calls.at(-1)).toContain('--https=8443');
  });

  test('이미 틀에 이은 포트는 그대로 쓴다', async () => {
    const t = cli({
      serving: {
        TCP: { 443: { HTTPS: true } },
        Web: { 'my-mac.tail1234.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:8801' } } } },
      },
    });
    expect(await connectTailscale(t.exec, PORT)).toMatchObject({ ok: true, publicUrl: 'https://my-mac.tail1234.ts.net' });
  });

  test('HTTPS 를 처음 켤 때는 허락 링크를 돌려준다', async () => {
    const link = 'https://login.tailscale.com/f/serve?node=abc';
    const t = cli({ serve: { code: 1, text: `Serve is not enabled on your tailnet.\nTo enable, visit:\n\n   ${link}\n` } });
    expect(await connectTailscale(t.exec, PORT)).toMatchObject({ ok: false, link });
  });

  test('설치하지 않았거나 로그인 전이면 이유를 알린다', async () => {
    expect(await connectTailscale(null, PORT)).toMatchObject({ ok: false });
    const off = cli({ status: { BackendState: 'NeedsLogin' } });
    expect(await connectTailscale(off.exec, PORT)).toMatchObject({ ok: false });
    expect(off.calls).toEqual(['status --json']);
  });

  test('허용을 기다리며 끝나지 않는 명령도 나온 링크를 돌려준다', async () => {
    const link = 'https://login.tailscale.com/f/serve?node=abc';
    const t = cli({ serve: { code: null, text: `To enable, visit:\n\n   ${link}` } });
    expect(await connectTailscale(t.exec, PORT)).toMatchObject({ ok: false, link });
  });

  test('응답이 없으면 로그인 문제로 말하지 않고 응답이 없다고 알린다', async () => {
    const silent = (): Promise<CommandOutput> => Promise.resolve({ code: null, text: '', timedOut: true });
    const r = await connectTailscale(silent, PORT);
    expect(r.ok).toBe(false);
    expect(r.result).toContain('응답하지 않습니다');
  });
});

describe('Tailscale 상태', () => {
  const PC = 'my-mac.tail1234.ts.net';
  const URL = `https://${PC}`;
  const SERVING = { Web: { [`${PC}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:8801' } } } } };
  const HTTPS = { ...RUNNING, Version: '1.106.7-t1-g2', CertDomains: [PC] };
  const look = async (exec: RunTailscale | null, publicUrl: string | null = null) => {
    const { steps } = await new Tailscale(() => exec, PORT).view(publicUrl);
    return Object.fromEntries(steps.map((s) => [s.id, s]));
  };
  const states = (r: Awaited<ReturnType<typeof look>>): string =>
    Object.values(r)
      .map((s) => s?.state)
      .join(' ');

  test('설치 전이면 설치만 할 일이고 나머지는 기다린다', async () => {
    expect(states(await look(null))).toBe('todo waiting waiting waiting waiting');
  });

  test('로그인 전, 꺼짐, 승인 대기, 앱 꺼짐, 응답 없음을 서로 다른 말로 알린다', async () => {
    const details = await Promise.all(
      ['NeedsLogin', 'Stopped', 'NeedsMachineAuth', 'Starting'].map(async (BackendState) => {
        const r = await look(cli({ status: { BackendState } }).exec);
        expect(states(r)).toBe('ok todo waiting waiting waiting');
        return r.login?.detail;
      }),
    );
    const off = await look(() => Promise.resolve({ code: 1, text: 'failed to connect to local Tailscale service' }));
    const silent = await look(() => Promise.resolve({ code: null, text: '', timedOut: true }));
    expect(new Set([...details, off.login?.detail, silent.login?.detail]).size).toBe(6);
  });

  test('HTTPS 를 켜지 않았으면 켜는 곳을 알리고, 주소는 기다린다', async () => {
    const r = await look(cli({}).exec);
    expect(states(r)).toBe('ok ok todo waiting todo');
    expect(r.https?.link).toBe('https://login.tailscale.com/admin/dns');
  });

  test('다 되면 모두 완료다. 폰은 같은 테일넷의 iOS, Android 기기를 본다', async () => {
    const Peer = { a: { HostName: 'iphone', OS: 'iOS', Online: true }, b: { HostName: 'nas', OS: 'linux', Online: true } };
    const r = await look(cli({ status: { ...HTTPS, Peer }, serving: SERVING }).exec, URL);
    expect(states(r)).toBe('ok ok ok ok ok');
    expect(r.install?.detail).toBe('버전 1.106.7');
    expect(r.phone?.detail).toBe('iphone 온라인');
  });

  test('로그인된 계정과 테일넷의 기기를 알린다. 이 PC 가 먼저다', async () => {
    const status = {
      ...HTTPS,
      Self: { DNSName: `${PC}.`, HostName: 'My Mac', OS: 'macOS', UserID: 7 },
      User: { 7: { LoginName: 'me@github' }, 8: { LoginName: 'other@github' } },
      Peer: { a: { HostName: 'localhost', DNSName: 'iphone.tail1234.ts.net.', OS: 'iOS', Online: false } },
    };
    const v = await new Tailscale(() => cli({ status }).exec, PORT).view(null);
    expect(v.account).toBe('me@github');
    expect(v.devices).toEqual([
      { name: 'my-mac', os: 'macOS', online: true, self: true },
      { name: 'iphone', os: 'iOS', online: false, self: false },
    ]);
    // 계정은 화면에만 보인다
    expect(JSON.stringify(v.log)).not.toContain('me@github');
  });

  test('저장된 주소로 이어져 있지 않으면 다시 연결하라고 알린다', async () => {
    expect((await look(cli({ status: HTTPS }).exec, URL)).address).toMatchObject({ state: 'todo' });
    expect((await look(cli({ status: HTTPS, serving: SERVING }).exec, URL)).address).toMatchObject({ state: 'ok' });
  });

  test('상태는 바뀔 때만 적고, 실패한 명령의 출력은 기록에 남긴다', async () => {
    const t = new Tailscale(
      () => cli({ status: HTTPS, serve: { code: 1, text: 'boom' } }).exec,
      PORT,
      () => 7,
    );
    await t.view(null);
    await t.view(null);
    expect((await t.view(null)).log).toEqual([{ at: 7, text: 'Tailscale 상태: Running, HTTPS 켜짐', error: false }]);
    expect((await t.connect()).ok).toBe(false);
    expect((await t.view(null)).log.filter((l) => l.error).map((l) => l.text)).toEqual(['boom', expect.stringContaining('종료 코드 1')]);
  });

  test('연결하는 중에 다시 누르면 명령을 또 돌리지 않는다', async () => {
    const c = cli({ status: HTTPS });
    const t = new Tailscale(() => c.exec, PORT);
    await Promise.all([t.connect(), t.connect()]);
    expect(c.calls.filter((x) => x.startsWith('serve --bg'))).toHaveLength(1);
  });
});

// 스크립트가 진짜 명령을 자식으로 띄우는 꼴(macOS 의 /usr/local/bin/tailscale)
describe.skipIf(isWindows())('명령 돌리기', () => {
  const alive = (pid: number): boolean => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  const wrapped = (body: string): string[] => ['sh', '-c', `sh -c '${body}'; true`];

  test('찾던 글이 나오면 명령이 끝나지 않아도 바로 돌아온다', async () => {
    const started = Date.now();
    const r = await runCommand(wrapped('echo "visit https://example.com/a"; sleep 30'), /https:\S+(?=\s)/, 20_000);
    expect(r).toMatchObject({ code: null, text: 'visit https://example.com/a' });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  test('상한이 지나면 자식이 출력을 붙잡고 있어도 돌아오고, 자식까지 끝낸다', async () => {
    const r = await runCommand(wrapped('echo $$; sleep 30; true'), undefined, 500);
    expect(r).toMatchObject({ code: null, timedOut: true });
    // 죽인 프로세스의 번호는 OS 가 거둬 갈 때까지 잠깐 남는다
    const until = Date.now() + 3_000;
    while (alive(Number(r.text)) && Date.now() < until) {
      await Bun.sleep(50);
    }
    expect(alive(Number(r.text))).toBe(false);
  });

  test('끝난 명령은 종료 코드와 글을 돌려준다', async () => {
    expect(await runCommand(['sh', '-c', 'echo a; echo b >&2; exit 3'])).toEqual({ code: 3, text: 'a\n\nb' });
  });
});
