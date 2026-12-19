/**
 * 평문 HTTP 로 붙어도 되는 허브 주소인가.
 *
 * Android 는 평문 HTTP 를 앱 전체로만 열 수 있다(`usesCleartextTraffic`, 주소 범위로는 열 수 없다). 그래서 앱이 직접 고른다:
 * `http://` 는 Tailscale(100.64.0.0/10, fd7a:115c:a1e0::/48), 사설망(10/8, 172.16/12, 192.168/16, fc00::/7),
 * 이 기기(127/8, ::1), 링크 로컬(169.254/16, fe80::/10)의 IP 와 `.local` 이름만 받는다. 그 밖은 `https://` 여야 한다.
 * 서명이 행세와 재전송을 막지만 응답은 평문이므로, 공용 인터넷 주소로는 평문을 보내지 않는다.
 *
 * iOS 의 ATS 는 IP 주소로 가는 요청을 막지 않는다(iOS 10 부터). `.local` 이름은 `NSAllowsLocalNetworking` 으로 연다(app.json).
 */
export function cleartextAllowed(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.local$/.test(h)) {
    return true;
  }
  const v4 = ipv4(h);
  if (v4 !== null) {
    const [a, b] = v4;
    return (
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  if (h.includes(':') && /^[0-9a-f:.]+$/.test(h)) {
    if (h === '::1') {
      return true;
    }
    const first = parseInt(h.split(':')[0] || '0', 16);
    // fc00::/7(ULA, Tailscale 의 fd7a:115c:a1e0::/48 포함), fe80::/10(링크 로컬)
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
  }
  return false;
}

function ipv4(h: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m === null) {
    return null;
  }
  const parts = m.slice(1).map(Number) as [number, number, number, number];
  return parts.every((n) => n <= 255) ? parts : null;
}
