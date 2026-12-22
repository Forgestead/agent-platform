/**
 * 관리 화면(한 장짜리 HTML). 기기 이름은 폰이 보낸 글이므로 `textContent` 로만 넣는다.
 * QR 그림은 허브가 만든 SVG 라 그대로 넣는다.
 * 대기 기기를 알아채려고 화면이 보이는 동안 3초마다 `/api/hub` 를 다시 읽는다(허브는 알림 연결이 없다).
 */
export function managePage(): string {
  return PAGE;
}

const PAGE = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Forgestead 허브</title>
<style>
  :root { color-scheme: light dark; --bg: #f6f7f9; --card: #fff; --line: #dfe3e8; --text: #1f2328; --muted: #59636e; --accent: #5b4be0; --warn: #fff4d6; --warn-line: #d9a93a; }
  @media (prefers-color-scheme: dark) { :root { --bg: #111317; --card: #1a1d23; --line: #2d323b; --text: #e8eaed; --muted: #9aa4b2; --accent: #8f83ff; --warn: #33290f; --warn-line: #7a5f1c; } }
  body { font-family: system-ui, sans-serif; max-width: 760px; margin: 2rem auto; padding: 0 1rem; background: var(--bg); color: var(--text); line-height: 1.55; }
  h1 { font-size: 1.35rem; margin: 0 0 1rem; } h2 { font-size: 1.05rem; margin: 0 0 .5rem; }
  section { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 1.1rem 1.2rem; margin-bottom: 1rem; }
  p { margin: .4rem 0; } .muted { color: var(--muted); font-size: .92rem; }
  .warn { background: var(--warn); border: 1px solid var(--warn-line); padding: .6rem .8rem; border-radius: 8px; }
  .row { display: flex; gap: .5rem; flex-wrap: wrap; align-items: center; margin-top: .6rem; }
  input[type=url] { flex: 1 1 18rem; padding: .5rem .7rem; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: inherit; font: inherit; }
  button { padding: .45rem .9rem; border: 1px solid var(--line); border-radius: 8px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
  button.main { background: var(--accent); border-color: var(--accent); color: #fff; } button:disabled { opacity: .5; cursor: default; }
  @media (prefers-color-scheme: dark) { button.main { color: #14121f; } }
  .item { display: flex; justify-content: space-between; gap: 1rem; flex-wrap: wrap; align-items: center; padding: .7rem 0; border-top: 1px solid var(--line); }
  .code { font-family: ui-monospace, monospace; font-size: 1.5rem; letter-spacing: .12em; }
  .pair { display: flex; gap: 1.4rem; flex-wrap: wrap; align-items: center; margin-top: .8rem; }
  #qr svg { width: 190px; height: 190px; background: #fff; border-radius: 8px; }
  a { color: var(--accent); }
</style>
</head>
<body>
<h1>Forgestead 허브</h1>
<p id="error" class="warn" hidden></p>
<p id="built" class="warn" hidden>웹앱을 아직 빌드하지 않았습니다. 허브를 끄고 <code>bun run start</code> 로 다시 띄우세요.</p>

<section>
  <h2>1. 폰에서 여는 주소</h2>
  <p id="address"></p>
  <p id="warning" class="warn" hidden></p>
  <p class="muted">PC 와 폰에 Tailscale 을 설치하고 같은 계정으로 로그인한 뒤 누르세요. 내 기기에서만 열리는 HTTPS 주소가 생깁니다.</p>
  <div class="row"><button id="tailscale" class="main">Tailscale 로 연결</button><span id="tsresult" class="muted"></span><a id="tslink" target="_blank" rel="noreferrer" hidden>링크 열기</a></div>
  <details><summary class="muted">주소를 직접 적기</summary>
    <form id="address-form" class="row"><input id="url" type="url" placeholder="https://my-mac.tail1234.ts.net"><button>저장</button></form>
  </details>
</section>

<section>
  <h2>2. 폰 등록</h2>
  <button id="add" class="main">폰 추가</button>
  <div id="pairing" hidden>
    <div class="pair">
      <div id="qr"></div>
      <div>
        <p>코드</p><p class="code" id="code"></p><p id="expires" class="muted"></p>
      </div>
    </div>
    <ol>
      <li>폰 카메라로 QR 을 읽어 주소를 엽니다.</li>
      <li>브라우저의 공유 메뉴에서 「홈 화면에 추가」를 누르고, 홈 화면의 아이콘으로 엽니다.</li>
      <li>코드를 넣습니다. 폰에 뜬 확인 숫자가 아래와 같을 때만 승인합니다.</li>
    </ol>
  </div>
  <div id="devices"></div>
</section>

<section>
  <h2>폰에 보이는 플랫폼</h2>
  <p class="muted">이 PC 에서 한 번이라도 켠 플랫폼이 자동으로 나옵니다. 지운 플랫폼은 여기서 빼세요.</p>
  <div id="platforms"></div>
</section>

<section>
  <h2>본인 확인</h2>
  <label><input type="checkbox" id="confirm"> 폰에서 승인, 채팅, 작업 시작을 할 때 Face ID 나 지문으로 확인합니다(확인하면 10분 동안 유지)</label>
</section>
<p class="muted" id="version"></p>
<script>
const $ = (id) => document.getElementById(id);
function time(ms) { return ms ? new Date(ms).toLocaleString() : '없음'; }
function showError(text) { $('error').textContent = text; $('error').hidden = !text; }
async function call(method, path, body) {
  const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { throw new Error(data.result || ('요청 실패 ' + res.status)); }
  return data;
}
function act(work) { return Promise.resolve().then(work).then(() => { showError(''); return load(); }).catch((e) => showError(e.message)); }
function button(label, onClick, main) {
  const b = document.createElement('button');
  b.textContent = label; if (main) b.className = 'main';
  b.addEventListener('click', () => act(onClick));
  return b;
}
function text(tag, value, cls) { const e = document.createElement(tag); e.textContent = value; if (cls) e.className = cls; return e; }
function item(title, sub, actions) {
  const row = text('div', '', 'item'); const left = document.createElement('div'); const right = document.createElement('div'); right.className = 'row'; right.style.marginTop = 0;
  left.append(text('div', title), text('div', sub, 'muted')); right.append(...actions); row.append(left, right); return row;
}
function deviceRow(d, hub) {
  const path = '/api/devices/' + encodeURIComponent(d.id);
  if (d.status === 'pending') {
    return item(d.name + ' (승인 대기)', '폰의 숫자와 같은지 보세요', [text('span', d.verifyCode, 'code'), button('승인', () => call('POST', path + '/approve'), true), button('거부', () => call('DELETE', path))]);
  }
  const sub = '마지막 접속 ' + time(d.lastSeenAt) + ', 알림 ' + (d.push && hub.pushEnabled ? '켜짐' : '꺼짐') + ', 본인 확인 ' + (d.passkey ? '등록됨' : '등록 전');
  const actions = [];
  if (d.passkey) actions.push(button('본인 확인 초기화', () => confirm('폰에서 본인 확인을 다시 등록하게 할까요?') ? call('DELETE', path + '/passkey') : null));
  actions.push(button('해제', () => confirm(d.name + ' 을(를) 해제할까요?') ? call('DELETE', path) : null));
  return item(d.name, sub, actions);
}
async function load() {
  const hub = await call('GET', '/api/hub');
  $('address').textContent = hub.publicUrl ? hub.publicUrl : '아직 정하지 않았습니다.';
  $('warning').textContent = hub.listenWarning || (hub.listenUrl ? '' : '밖 리스너가 꺼져 있습니다(MOBILE_HUB_LISTEN=off).');
  $('warning').hidden = !$('warning').textContent;
  $('built').hidden = hub.appBuilt;
  $('add').disabled = !hub.publicUrl || !hub.listenUrl;
  $('confirm').checked = hub.confirmRequired;
  $('version').textContent = '허브 ' + hub.version;
  const devices = hub.devices.map((d) => deviceRow(d, hub));
  $('devices').replaceChildren(...(devices.length ? devices : [text('p', '등록한 폰이 없습니다.', 'muted')]));
  const platforms = hub.platforms.map((p) => item(p.name, p.running ? '켜짐' : '꺼짐', p.running ? [] : [button('빼기', () => call('DELETE', '/api/platforms/' + p.id))]));
  $('platforms').replaceChildren(...(platforms.length ? platforms : [text('p', '아직 켠 플랫폼이 없습니다. 플랫폼을 켜면 여기에 나옵니다.', 'muted')]));
}
$('tailscale').addEventListener('click', () => act(async () => {
  $('tailscale').disabled = true; $('tsresult').textContent = '연결하는 중'; $('tslink').hidden = true;
  try {
    const r = await call('POST', '/api/tailscale');
    $('tsresult').textContent = r.result;
    if (r.link) { $('tslink').href = r.link; $('tslink').hidden = false; }
  } catch (e) { $('tsresult').textContent = ''; throw e; } finally { $('tailscale').disabled = false; }
}));
$('address-form').addEventListener('submit', (e) => { e.preventDefault(); act(() => call('PATCH', '/api/settings', { publicUrl: $('url').value })); });
$('confirm').addEventListener('change', (e) => {
  const on = e.target.checked;
  act(() => on || confirm('끄면 잠기지 않은 폰을 쥔 사람이 바로 승인하고 작업을 시킬 수 있습니다. 끌까요?') ? call('PATCH', '/api/settings', { confirmRequired: on }) : null);
});
$('add').addEventListener('click', () => act(async () => {
  const p = await call('POST', '/api/pairings');
  $('qr').innerHTML = p.svg || '';
  $('code').textContent = p.code.slice(0, 4) + '-' + p.code.slice(4);
  $('expires').textContent = new Date(p.expiresAt).toLocaleTimeString() + ' 까지, 한 번만 쓸 수 있습니다.';
  $('pairing').hidden = false;
}));
load().catch((e) => showError(e.message));
setInterval(() => { if (!document.hidden) load().catch((e) => showError(e.message)); }, 3000);
</script>
</body>
</html>
`;
