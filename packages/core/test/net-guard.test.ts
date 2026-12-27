import { expect, test } from 'bun:test';

import { isBlockedAddress } from '../src/http/net-guard.ts';

test('막는 주소: 루프백, 사설, 링크 로컬, CGNAT, 지정 안 됨, IPv6 사설과 IPv4 대응', () => {
  for (const ip of [
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.0.10',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '64:ff9b::a00:1',
    'not-an-ip',
  ]) {
    expect(isBlockedAddress(ip), ip).toBe(true);
  }
  for (const ip of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8', '2001:4860:4860::8888']) {
    expect(isBlockedAddress(ip), ip).toBe(false);
  }
});

test('IPv4를 품는 옛 IPv6 꼴도 막는다: IPv4 호환(::/96), 6to4(2002::/16), Teredo(2001::/32)', () => {
  for (const ip of [
    '::7f00:1',
    '::127.0.0.1',
    '::a00:1',
    '::8.8.8.8',
    '2002:7f00:1::',
    '2002:c0a8:1::1',
    '2002:808:808::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
  ]) {
    expect(isBlockedAddress(ip), ip).toBe(true);
  }
});
