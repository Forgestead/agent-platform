import { expect, test, type Route } from '@playwright/test';
import { collectConsoleErrors } from '../support/console.ts';
import { openScreen, reloadScreen } from '../support/screen.ts';
import { shot } from '../support/shot.ts';

// The built-in Context7 server on Settings → MCP. The switch goes to the real API (the QA home's own .env); the key is
// answered by a fake response so no key is ever written. Context7 itself is never called.

test('TC-060 기본 제공 MCP: 기본은 꺼짐, 켜면 다시 열어도 켜져 있고 키는 다시 보이지 않는다', { tag: ['@core'] }, async ({ page }, testInfo) => {
  const errors = collectConsoleErrors(page);
  let ui = await openScreen(page, '/settings#s=mcp');
  try {
    const chk = ui.locator('#c7Enabled');
    await expect(chk).toBeEnabled();
    await expect(chk).not.toBeChecked();
    await expect(ui.locator('#c7Hint')).toContainText('외부 서비스인 Context7로 전송됩니다');
    await expect(ui.locator('#c7Usage')).toContainText('이번 달 조회 0회 · API 키 없음');
    await shot(page, testInfo, 'default-off');

    await chk.click();
    await expect(chk).toBeChecked();
    ui = await reloadScreen(page);
    await expect(ui.locator('#c7Enabled')).toBeChecked();
    await expect(ui.locator('#c7Hint')).toContainText('활동 로그');

    const posts: string[] = [];
    await page.route(/\/api\/mcp-servers\/context7\/key$/, (route: Route) => {
      posts.push(route.request().postData() ?? '');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, result: 'API 키를 저장했습니다.' }) });
    });
    await ui.locator('#c7EditKey').click();
    await expect(ui.locator('#c7SaveKey')).toBeDisabled();
    await ui.locator('#c7Key').fill('ctx7sk-qa-test-only');
    await shot(page, testInfo, 'key-form');
    await ui.locator('#c7SaveKey').click();
    await expect(ui.locator('#c7Key')).toHaveCount(0);
    expect(posts).toEqual(['key=ctx7sk-qa-test-only']);

    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await shot(page, testInfo, 'narrow');
  } finally {
    await page.request.post('/api/mcp-servers/context7/enabled', { form: { on: 'false' }, headers: { Origin: new URL(page.url()).origin } });
  }
  expect(errors).toEqual([]);
});
