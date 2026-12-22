import { describe, expect, test } from 'bun:test';
import { ConfigError, DEFAULT_PORT, externalUrl, externalWarning, isTailscale, loadConfig, parseListen } from '../src/config.ts';

describe('설정', () => {
  test('기본값: 로컬 8800, 밖 리스너는 이 PC 의 8801, 홈의 .forgestead/hub', () => {
    const c = loadConfig({}, new Map(), '/home/u');
    expect(c.port).toBe(DEFAULT_PORT);
    expect(c.listen).toEqual({ host: '127.0.0.1', port: 8801 });
    expect(loadConfig({ MOBILE_HUB_LISTEN: 'off' }, new Map(), '/home/u').listen).toBeNull();
    expect(c.dir).toBe('/home/u/.forgestead/hub');
    expect(c.tls).toBeNull();
  });

  test('OS 환경이 .env 보다 먼저다', () => {
    const c = loadConfig({ MOBILE_HUB_PORT: '9000' }, new Map([['MOBILE_HUB_PORT', '9100'], ['MOBILE_HUB_LISTEN', '100.64.1.2:8801']]), '/h');
    expect(c.port).toBe(9000);
    expect(c.listen).toEqual({ host: '100.64.1.2', port: 8801 });
  });

  test('잘못된 값은 ConfigError', () => {
    expect(() => parseListen('8801')).toThrow(ConfigError);
    expect(() => parseListen('host:99999')).toThrow(ConfigError);
    expect(() => loadConfig({ MOBILE_HUB_DIR: 'rel/dir' }, new Map(), '/h')).toThrow(ConfigError);
    expect(() => loadConfig({ MOBILE_HUB_TLS_CERT: '/c.pem' }, new Map(), '/h')).toThrow(ConfigError);
  });

  test('IPv6 주소', () => {
    expect(parseListen('[fd7a:115c::1]:8801')).toEqual({ host: 'fd7a:115c::1', port: 8801 });
    expect(externalUrl({ host: 'fd7a:115c::1', port: 8801 }, false)).toBe('http://[fd7a:115c::1]:8801');
  });

  test('평문을 Tailscale 밖에 열면 경고한다', () => {
    expect(isTailscale('100.64.0.1')).toBe(true);
    expect(isTailscale('100.128.0.1')).toBe(false);
    expect(externalWarning({ host: '100.100.1.1', port: 1 }, false)).toBeNull();
    expect(externalWarning({ host: '127.0.0.1', port: 1 }, false)).toBeNull();
    expect(externalWarning({ host: '192.168.0.10', port: 1 }, false)).not.toBeNull();
    expect(externalWarning({ host: '0.0.0.0', port: 1 }, false)).not.toBeNull();
    expect(externalWarning({ host: '192.168.0.10', port: 1 }, true)).toBeNull();
    expect(externalUrl({ host: '192.168.0.10', port: 8801 }, true)).toBe('https://192.168.0.10:8801');
  });
});
