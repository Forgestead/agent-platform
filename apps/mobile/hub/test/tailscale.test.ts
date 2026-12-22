import { describe, expect, test } from 'bun:test';
import { connectTailscale, type CommandOutput } from '../src/tailscale.ts';

const LISTEN = { host: '127.0.0.1', port: 8801 };
const RUNNING = { BackendState: 'Running', Self: { DNSName: 'my-mac.tail1234.ts.net.' } };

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
  test('내 테일넷의 HTTPS 443 을 밖 리스너에 잇고 주소를 돌려준다', async () => {
    const t = cli({});
    expect(await connectTailscale(t.exec, LISTEN)).toMatchObject({ ok: true, publicUrl: 'https://my-mac.tail1234.ts.net' });
    expect(t.calls.at(-1)).toBe('serve --bg --yes --https=443 http://127.0.0.1:8801');
  });

  test('443 을 다른 서비스가 쓰면 덮지 않고 다음 포트를 쓴다', async () => {
    const t = cli({
      serving: { TCP: { 443: { HTTPS: true } }, Web: { 'my-mac.tail1234.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:3000' } } } } },
    });
    expect(await connectTailscale(t.exec, LISTEN)).toMatchObject({ ok: true, publicUrl: 'https://my-mac.tail1234.ts.net:8443' });
    expect(t.calls.at(-1)).toContain('--https=8443');
  });

  test('이미 허브에 이은 포트는 그대로 쓴다', async () => {
    const t = cli({
      serving: { TCP: { 443: { HTTPS: true } }, Web: { 'my-mac.tail1234.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:8801' } } } } },
    });
    expect(await connectTailscale(t.exec, LISTEN)).toMatchObject({ ok: true, publicUrl: 'https://my-mac.tail1234.ts.net' });
  });

  test('HTTPS 를 처음 켤 때는 허락 링크를 돌려준다', async () => {
    const link = 'https://login.tailscale.com/f/serve?node=abc';
    const t = cli({ serve: { code: 1, text: `Serve is not enabled on your tailnet.\nTo enable, visit:\n\n   ${link}\n` } });
    expect(await connectTailscale(t.exec, LISTEN)).toMatchObject({ ok: false, link });
  });

  test('설치하지 않았거나, 로그인 전이거나, 밖 리스너가 다른 주소면 이유를 알린다', async () => {
    expect(await connectTailscale(null, LISTEN)).toMatchObject({ ok: false });
    const off = cli({ status: { BackendState: 'NeedsLogin' } });
    expect(await connectTailscale(off.exec, LISTEN)).toMatchObject({ ok: false });
    expect(off.calls).toEqual(['status --json']);
    expect(await connectTailscale(cli({}).exec, { host: '192.168.0.2', port: 8801 })).toMatchObject({ ok: false });
  });
});
