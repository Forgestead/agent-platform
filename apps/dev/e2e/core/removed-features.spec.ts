import { test, expect, type Frame, type Page } from '@playwright/test';
import { shot } from '../support/shot.ts';
import { collectConsoleErrors } from '../support/console.ts';
import { openScreen } from '../support/screen.ts';

// Paths removed by FR-207 (05 section 2.2) plus the status endpoints the screens must stop calling.
const REMOVED_API =
  /\/api\/(status|rooms|rooms-config|recent|docs-status|docs-refresh|docs-search|preview|llm-test|mcp-ask|mcp-status)(\?|\/|$)|\/shots(\?|$)/;
const SCREENS = ['/home', '/settings', '/agent'] as const;

// TC-014 part: APIs removed by T-007 (GET answers 404) and by T-018 (GET and POST answer 404).
const REMOVED_PATHS_T007 = [
  '/api/rooms',
  '/api/rooms-config',
  '/api/recent',
  '/api/docs-status',
  '/api/docs-refresh',
  '/api/docs-search',
  '/api/docs-read',
  '/api/status',
] as const;
const REMOVED_PATHS_T018 = ['/api/llm-test', '/api/mcp-ask', '/api/mcp-status'] as const;
// The messenger (Telegram) was removed in 3.11.0.
const REMOVED_PATHS_MESSENGER = ['/api/messenger-notify'] as const;
const EXPECTED_PORTS = ['agent'];

// Records requests to removed paths and every failed request (network failure or status >= 400).
function watchRequests(page: Page) {
  const removed: string[] = [];
  const failed: string[] = [];
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname + new URL(req.url()).search;
    if (REMOVED_API.test(path)) removed.push(`${req.method()} ${path}`);
  });
  page.on('requestfailed', (req) => failed.push(`${req.method()} ${new URL(req.url()).pathname} ${req.failure()?.errorText}`));
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('favicon')) failed.push(`${res.status()} ${new URL(res.url()).pathname}`);
  });
  return { removed, failed };
}

async function bodyText(ui: Frame): Promise<string> {
  return ui.locator('body').innerText();
}

// TC-014 part: removed endpoints answer 404, kept APIs stay up.
async function expectRemovedApis(page: Page): Promise<void> {
  for (const path of REMOVED_PATHS_T007) {
    // GET only; a POST-only mapping left behind would answer 405 here.
    expect((await page.request.get(path)).status(), `GET ${path}`).toBe(404);
  }
  for (const path of [...REMOVED_PATHS_T018, ...REMOVED_PATHS_MESSENGER]) {
    expect((await page.request.get(path)).status(), `GET ${path}`).toBe(404);
    expect((await page.request.post(path)).status(), `POST ${path}`).toBe(404);
  }
  // Kept: system status and the user-defined MCP list.
  expect((await page.request.get('/api/system/status')).status()).toBe(200);
  expect((await page.request.get('/api/mcp-servers')).status()).toBe(200);

  // API shape: no knowledge port, the coding agent port only, no chat/tool model.
  const platform = await (await page.request.get('/api/platform')).json();
  expect(Object.keys(platform.ports)).not.toContain('knowledge');
  expect(platform.ports.map((p: { port: string }) => p.port)).toEqual(EXPECTED_PORTS);
  expect(Object.keys(platform)).not.toContain('chatModel');
  expect(Object.keys(platform)).not.toContain('toolChatModel');
}

test('TC-013 제거 대상 요소·API가 되살아나지 않고 남은 화면이 정상 동작한다 (+ TC-014 제거 API 404)', { tag: ['@core'] }, async ({ page }, testInfo) => {
  const errors = collectConsoleErrors(page);
  const req = watchRequests(page);

  // TC-014 part: API probes first (APIRequestContext calls raise no page events, so the watcher stays clean).
  await expectRemovedApis(page);

  // Home: no messenger statistics card, KPI sub text changed, no knowledge (RAG) wording, one integration row.
  let ui = await openScreen(page, '/home');
  await expect(ui.getByRole('heading', { name: /연동 상태/ })).toBeVisible();
  await expect(ui.locator('#homeMessenger')).toHaveCount(0);
  // The old 'LLM · 지식' wording must never appear.
  await expect(ui.getByRole('link', { name: /^연동 \d+ \/ \d+ 정상/ })).toBeVisible();
  const home = await bodyText(ui);
  expect(home).not.toMatch(/수집 메시지|메신저|LLM · 지식/);
  expect(home).not.toMatch(/지식|RAG/);
  await expect(ui.locator('#homePorts .prow')).toHaveCount(1);
  await shot(page, testInfo, 'home');

  // Settings: no RAG card, no built-in ops MCP status/query, no preview item, no knowledge row;
  // integration card has one row; custom MCP form opens. One section (#s=…) is shown at a time (opened ones stay
  // hidden in the document), so the removed ids / headings are checked in every section once it has loaded,
  // the MCP card in the MCP section and the setup check / integration card in the system section.
  ui = await openScreen(page, '/settings#s=mcp');
  await expect(ui.getByRole('heading', { name: 'MCP 서버' })).toBeVisible();
  const mcpCard = await ui.locator('section.card', { has: ui.getByRole('heading', { name: 'MCP 서버' }) }).innerText();
  expect(mcpCard).not.toMatch(/@AI 운영|운영 MCP|운영 질의/);
  await ui.getByRole('button', { name: '+ 서버 추가' }).click();
  await expect(ui.locator('#mfName')).toBeVisible();
  await shot(page, testInfo, 'platform-mcp-form');
  const ids = ['#mcpServers', '#mcpSummary', '#mcpQ', '#mcpAskBtn', '#mcpAnswer', '#previewStat'];
  // Every section: no removed ids, no ops-MCP / RAG card heading, no preview / room-collection / knowledge wording.
  // Rows drawn from the preview setup check are T-009's concern (checked below, not here).
  for (const sec of ['agent', 'projects', 'skills', 'mcp', 'system']) {
    await ui.locator(`.snav a[data-sec="${sec}"]`).click();
    await expect(ui.locator('.spane')).toHaveAttribute('data-sec', sec);
    // Wait until the section has loaded (no skeleton rows / loading text), so the absence checks see its cards.
    const box = ui.locator(`.ssec[data-sec="${sec}"]`);
    await expect(box.locator('.card > h2').first()).toBeVisible();
    await expect(box.locator('.skel')).toHaveCount(0, { timeout: 20_000 }); // the setup check can take a while
    await expect(box).not.toContainText('불러오는 중');
    for (const id of ids) await expect(ui.locator(id), `${sec} ${id}`).toHaveCount(0);
    await expect(ui.getByRole('heading', { name: /운영 MCP/ })).toHaveCount(0);
    await expect(ui.getByRole('heading', { name: /사내 문서|RAG/ })).toHaveCount(0);
    expect(await bodyText(ui), sec).not.toMatch(/프리뷰 스크린샷/);
    await expect(ui.getByText('방 목록 · 메시지 수집')).toHaveCount(0);
    await expect(ui.locator('body')).not.toContainText(/지식|RAG/);
  }
  // System section (the loop ends there). T-009: the setup check (설치 점검) lists its rows but has no 「로컬 프리뷰(화면 검증)」 row.
  const doctorRows = ui.locator('#doctorList .doc');
  await expect(doctorRows.first()).toBeVisible();
  expect(await doctorRows.count()).toBeGreaterThan(0);
  await expect(ui.locator('#doctorList')).not.toContainText(/프리뷰/);
  await expect(ui.locator('#doctorList .doc b', { hasText: '로컬 프리뷰' })).toHaveCount(0);
  await shot(page, testInfo, 'platform-doctor');
  // Integration card: the coding agent row only. Health of each port depends on the host
  // (no Claude CLI login in QA), so only the denominator is fixed.
  await expect(ui.locator('#platPorts .plat')).toHaveCount(1);
  const portCard = await ui.locator('#platPorts').innerText();
  expect(portCard).toMatch(/코딩 에이전트/);
  expect(portCard).not.toMatch(/메신저|채팅 모델|도구 모델|운영 MCP/);
  await expect(ui.locator('#platSummary')).toHaveText(/^(1개 모두 정상|\d+\/1 정상)$/);
  await shot(page, testInfo, 'platform-ports');

  // Agent: no screenshot gallery (final result screen).
  ui = await openScreen(page, '/agent');
  await expect(ui.getByText('세션을 선택하세요')).toBeVisible();
  await expect(ui.locator('#shots')).toHaveCount(0);
  expect(await bodyText(ui)).not.toMatch(/프리뷰 스크린샷|프리뷰 열기/);
  await shot(page, testInfo, 'agent');

  // Every screen was loaded without calls to removed paths, failed requests or console errors.
  expect(SCREENS.length).toBe(3);
  expect(req.removed).toEqual([]);
  expect(req.failed).toEqual([]);
  expect(errors).toEqual([]);
});
