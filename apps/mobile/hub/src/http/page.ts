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
  body { font-family: system-ui, sans-serif; max-width: 720px; margin: 2rem auto; padding: 0 1rem; color: #1f2328; }
  h1 { font-size: 1.4rem; }
  .warn { background: #fff8c5; border: 1px solid #d4a72c; padding: .6rem .8rem; border-radius: 6px; }
  .muted { color: #59636e; }
  table { width: 100%; border-collapse: collapse; margin-top: 1rem; }
  td, th { text-align: left; padding: .5rem; border-bottom: 1px solid #d1d9e0; }
  .code { font-family: ui-monospace, monospace; font-size: 1.2rem; letter-spacing: .15em; }
  button { padding: .35rem .8rem; margin-right: .3rem; cursor: pointer; }
  #qr svg { width: 240px; height: 240px; }
</style>
</head>
<body>
<h1>Forgestead 허브</h1>
<p id="external" class="muted"></p>
<p id="warning" class="warn" hidden></p>
<button id="add">기기 추가</button>
<div id="pairing" hidden>
  <p>폰의 Forgestead 앱으로 QR 을 읽으세요. <span id="expires" class="muted"></span></p>
  <div id="qr"></div>
</div>
<table>
  <thead><tr><th>기기</th><th>상태</th><th>확인 숫자</th><th>마지막 요청</th><th>푸시</th><th></th></tr></thead>
  <tbody id="devices"></tbody>
</table>
<p id="error" class="warn" hidden></p>
<script>
const $ = (id) => document.getElementById(id);
function time(ms) { return ms ? new Date(ms).toLocaleString() : '-'; }
function showError(text) { const e = $('error'); e.textContent = text; e.hidden = !text; }
async function call(method, path) {
  const res = await fetch(path, { method, headers: { 'Content-Type': 'application/json' } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { throw new Error(body.result || ('요청 실패 ' + res.status)); }
  return body;
}
function button(label, onClick) {
  const b = document.createElement('button');
  b.textContent = label;
  b.addEventListener('click', () => onClick().then(load).catch((e) => showError(e.message)));
  return b;
}
async function load() {
  const hub = await call('GET', '/api/hub');
  $('external').textContent = hub.externalUrl ? '폰이 붙는 주소: ' + hub.externalUrl : '밖 리스너가 꺼져 있습니다. .env 의 MOBILE_HUB_LISTEN 을 정하고 다시 띄우세요.';
  $('warning').textContent = hub.externalWarning || '';
  $('warning').hidden = !hub.externalWarning;
  $('add').disabled = !hub.externalUrl;
  const rows = $('devices');
  rows.replaceChildren();
  for (const d of hub.devices) {
    const tr = document.createElement('tr');
    const cells = [d.name + ' (' + d.os + ')', d.status === 'active' ? '승인됨' : '승인 대기', d.verifyCode, time(d.lastSeenAt), d.push ? (hub.pushEnabled ? '켜짐' : '허브에서 끔') : '꺼짐'];
    for (const text of cells) { const td = document.createElement('td'); td.textContent = text; tr.append(td); }
    tr.children[2].className = 'code';
    const actions = document.createElement('td');
    if (d.status === 'pending') {
      actions.append(button('승인', () => call('POST', '/api/devices/' + encodeURIComponent(d.id) + '/approve')));
      actions.append(button('거부', () => call('DELETE', '/api/devices/' + encodeURIComponent(d.id))));
    } else {
      actions.append(button('해제', () => confirm(d.name + ' 을(를) 해제할까요?') ? call('DELETE', '/api/devices/' + encodeURIComponent(d.id)) : Promise.resolve()));
    }
    tr.append(actions);
    rows.append(tr);
  }
  if (hub.devices.length === 0) {
    const tr = document.createElement('tr'); const td = document.createElement('td');
    td.colSpan = 5; td.className = 'muted'; td.textContent = '등록한 기기가 없습니다.';
    tr.append(td); rows.append(tr);
  }
}
$('add').addEventListener('click', async () => {
  try {
    const p = await call('POST', '/api/pairings');
    $('qr').innerHTML = p.svg || '';
    $('expires').textContent = new Date(p.expiresAt).toLocaleTimeString() + ' 까지 쓸 수 있습니다. 폰에 뜬 확인 숫자가 아래 표와 같을 때만 승인하세요.';
    $('pairing').hidden = false;
    showError('');
  } catch (e) { showError(e.message); }
});
load().catch((e) => showError(e.message));
setInterval(() => { if (!document.hidden) load().catch((e) => showError(e.message)); }, 3000);
</script>
</body>
</html>
`;
