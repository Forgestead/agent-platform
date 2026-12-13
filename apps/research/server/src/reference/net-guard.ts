import { isIPv4, isIPv6 } from 'node:net';

/**
 * 내려받기가 닿으면 안 되는 주소인가: 루프백, 사설, 링크 로컬, CGNAT, 문서·시험용, 멀티캐스트, 예약, 지정 안 됨.
 * IPv6 는 ULA(fc00::/7), 링크 로컬(fe80::/10), 멀티캐스트, IPv4 대응(::ffff:a.b.c.d)과 NAT64(64:ff9b::/96)의 IPv4 를 본다.
 * IP 가 아닌 글은 막는다(판단할 수 없다).
 */
export function isBlockedAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  if (isIPv4(ip)) {
    return blockedV4(ip);
  }
  if (isIPv6(ip)) {
    return blockedV6(ip);
  }
  return true;
}

const V4_BLOCKS: readonly (readonly [string, number])[] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function v4Number(ip: string): number {
  return ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
}

function blockedV4(ip: string): boolean {
  const n = v4Number(ip);
  return V4_BLOCKS.some(([base, bits]) => {
    const size = 2 ** (32 - bits);
    const start = v4Number(base);
    return n >= start && n < start + size;
  });
}

/** IPv6 를 16비트 8개로 편다(끝의 IPv4 표기도 받는다). */
function v6Groups(ip: string): number[] {
  let text = ip.toLowerCase();
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (v4 !== null && v4[1] !== undefined) {
    const n = v4Number(v4[1]);
    text = `${text.slice(0, -v4[1].length)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head = '', tail] = text.split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  const fill = tail === undefined ? [] : new Array<string>(8 - left.length - right.length).fill('0');
  return [...left, ...fill, ...right].map((g) => Number.parseInt(g, 16));
}

function blockedV6(ip: string): boolean {
  const g = v6Groups(ip);
  if (g.length !== 8 || g.some((x) => Number.isNaN(x))) {
    return true;
  }
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, h = 0, i = 0] = g;
  const allZeroHead = a === 0 && b === 0 && c === 0 && d === 0 && e === 0;
  if (allZeroHead && f === 0) {
    return true; // ::, ::1, IPv4 호환(::/96, ::7f00:1 = 127.0.0.1) — 옛 꼴이라 통째로 막는다
  }
  if (allZeroHead && f === 0xffff) {
    return blockedV4(`${h >> 8}.${h & 0xff}.${i >> 8}.${i & 0xff}`); // ::ffff:a.b.c.d
  }
  if (a === 0x64 && b === 0xff9b && c === 0 && d === 0 && e === 0 && f === 0) {
    return blockedV4(`${h >> 8}.${h & 0xff}.${i >> 8}.${i & 0xff}`); // NAT64
  }
  if ((a & 0xfe00) === 0xfc00 || (a & 0xffc0) === 0xfe80 || (a & 0xff00) === 0xff00) {
    return true; // ULA, 링크 로컬, 멀티캐스트
  }
  if (a === 0x2001 && b === 0x0db8) {
    return true; // 문서용
  }
  if (a === 0x2002 || (a === 0x2001 && b === 0)) {
    return true; // 6to4(2002::/16), Teredo(2001::/32): 안에 IPv4 를 품어 내부망으로 갈 수 있다
  }
  return false;
}
