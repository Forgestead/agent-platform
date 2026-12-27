import { test, expect, type Route } from '@playwright/test';
import { shot } from '../support/shot.ts';
import { collectConsoleErrors } from '../support/console.ts';
import { openScreen, reloadScreen } from '../support/screen.ts';

// Settings → issue automation (the real API — the empty DB starts with both off) and the per-project settings panel
// of the target projects section (page-level fake API — the real GitHub is never called, the app's targets never change).

const PROJECT = 'demo-user/alpha';
const NARROW = 390;

test('TC-045 이슈 자동화: 기본은 꺼짐, 켜면 다시 열어도 켜져 있다', { tag: ['@core'] }, async ({ page }, testInfo) => {
  const errors = collectConsoleErrors(page);
  let ui = await openScreen(page, '/settings#s=automation');
  try {
    const design = ui.locator('#autoDesignChk');
    await expect(design).toBeEnabled();
    await expect(design).not.toBeChecked();
    await expect(ui.locator('#autoReviewChk')).not.toBeChecked();
    await shot(page, testInfo, 'default-off');

    await design.click(); // a controlled checkbox: click, then wait for the state the server returned
    await expect(design).toBeChecked();
    ui = await reloadScreen(page);
    await expect(ui.locator('#autoDesignChk')).toBeChecked();
    await expect(ui.locator('#autoReviewChk')).not.toBeChecked();
    await shot(page, testInfo, 'design-on');
  } finally {
    // Leave the shared QA instance as it was (later specs expect both off).
    await page.request.post('/api/issue-automation?which=design&on=false');
  }
  expect(errors).toEqual([]);
});

test('TC-046 프로젝트 설정: 제안으로 개발 브랜치를 정하고 검사 명령을 저장한다', { tag: ['@core'] }, async ({ page }, testInfo) => {
  const errors = collectConsoleErrors(page);
  const scrollWidth = () => page.evaluate(() => document.documentElement.scrollWidth);
  const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  const posts: Record<string, string>[] = [];
  const saved: Record<string, string> = {};
  let checkGate = false;
  let docPaths: string[] = [];
  let conventions = '';
  await page.route(/\/api\/issues-projects(\?|$)/, (route) =>
    json(route, { enabled: true, projects: [{ path: PROJECT, id: 1, webUrl: `https://github.com/${PROJECT}`, defaultBranch: 'main' }] }),
  );
  await page.route(/\/api\/project-settings(\?|$)/, (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      const form = Object.fromEntries(new URLSearchParams(req.postData() ?? ''));
      posts.push(form);
      // Like the server: keys not sent stay, an empty value clears.
      for (const k of ['devBranch', 'deployBranch', 'verifyCommand']) {
        if (k in form) {
          if (form[k] === '') {
            delete saved[k];
          } else {
            saved[k] = form[k]!;
          }
        }
      }
      if (form.checkGate !== undefined) {
        checkGate = form.checkGate === 'true';
      }
      if (form.docPaths !== undefined) {
        docPaths = form.docPaths.split('\n').filter((p) => p !== '');
      }
      conventions = form.conventions ?? conventions;
      return json(route, { ok: true, result: `${PROJECT} 설정을 저장했습니다.` });
    }
    return json(route, {
      path: PROJECT,
      saved: { ...saved, ...(docPaths.length > 0 ? { docPaths } : {}), ...(checkGate ? { checkGate } : {}), ...(conventions !== '' ? { conventions } : {}) },
      defaultBranch: 'main',
      devBranch: saved.devBranch ?? 'main',
      deployBranch: saved.deployBranch ?? 'main',
      suggestDev: saved.devBranch === undefined ? 'develop' : null,
      envVerifyCommand: null,
      error: null,
      mergeMethod: null, // like the server: null is auto
      autoMergeDeploy: false,
      devBranchSaved: saved.devBranch !== undefined,
      deployGuessed: saved.deployBranch === undefined,
    });
  });

  let draft: { jobId: number | null; state: string; text: string | null; error: null } = { jobId: null, state: 'none', text: null, error: null };
  await page.route(/\/api\/project-conventions/, (route) => {
    if (route.request().method() === 'POST') {
      draft = { ...draft, jobId: 12, state: 'running' };
      return json(route, { ok: true, result: '코드 관례 초안 만들기를 요청했습니다' });
    }
    return json(route, draft);
  });

  const ui = await openScreen(page, '/settings#s=projects');
  await ui.locator('#projList .chip', { hasText: PROJECT }).locator('a.gear').click();
  const panel = ui.locator('#projSettings');
  await expect(panel).toBeVisible();
  await expect(page).toHaveURL(/#s=projects&p=demo-user%2Falpha$/);
  await expect(panel.locator('#psSuggest')).toContainText('develop 브랜치가 있습니다');
  await shot(page, testInfo, 'suggest');

  // The rest runs at 390px: labels, inputs, hints and the suggestion wrap inside the width (no horizontal scroll).
  await page.setViewportSize({ width: NARROW, height: 844 });
  await expect(panel.locator('#psUseDev')).toBeVisible();
  expect(await scrollWidth()).toBeLessThanOrEqual(NARROW);
  await shot(page, testInfo, 'suggest-narrow');

  await panel.getByRole('button', { name: '개발 브랜치로 쓰기' }).click();
  await expect(panel.locator('#psSuggest')).toHaveCount(0);
  await expect(panel.locator('#psDev')).toHaveValue('develop');
  await panel.locator('#psVerify').fill('./gradlew test');
  await panel.locator('#psSave').click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[0]).toEqual({ path: PROJECT, devBranch: 'develop' });
  expect(posts[1]).toEqual({ path: PROJECT, devBranch: 'develop', deployBranch: '', verifyCommand: './gradlew test', mergeMethod: 'auto' });
  await expect(panel.locator('#psVerify')).toHaveValue('./gradlew test');
  expect(await scrollWidth()).toBeLessThanOrEqual(NARROW);
  await shot(page, testInfo, 'saved');

  // Reference docs go out only when changed, one path per line.
  await panel.locator('#psDocs').fill('docs\nREADME.md');
  await panel.locator('#psSave').click();
  await expect.poll(() => posts.length).toBe(3);
  expect(posts[2]).toMatchObject({ docPaths: 'docs\nREADME.md' });
  await expect(panel.locator('#psDocs')).toHaveValue('docs\nREADME.md');
  expect(await scrollWidth()).toBeLessThanOrEqual(NARROW);
  await shot(page, testInfo, 'docs');

  // A web address: saving fetches a page that was never fetched, then its state is listed.
  const guide = 'https://docs.example/guide/date-format';
  const down = 'https://docs.example/down';
  let fetched = 0;
  await page.route(/\/api\/project-docs(\/refresh)?(\?|$)/, (route) => {
    fetched += route.request().method() === 'POST' ? 1 : 0;
    const none = { title: null, chars: 0, fetchedAt: null, error: null };
    const pages = [
      { url: guide, ...none, ...(fetched > 0 ? { title: '날짜 표기 규칙', chars: 3120, fetchedAt: '2026-12-20T03:00:00Z' } : {}) },
      { url: down, ...none, ...(fetched > 0 ? { error: '서버가 503로 답했습니다.' } : {}) },
    ];
    return json(route, { pages });
  });
  await expect(panel.locator('#psWebDocs')).toHaveCount(0);
  await panel.locator('#psDocs').fill(`docs\n${guide}\n${down}`);
  await panel.locator('#psSave').click();
  await expect.poll(() => posts.length).toBe(4);
  expect(posts[3]).toMatchObject({ docPaths: `docs\n${guide}\n${down}` });
  await expect(panel.locator('#psWebDocs')).toContainText('날짜 표기 규칙');
  await expect(panel.locator('#psWebDocs')).toContainText('3,120자');
  await expect(panel.locator('#psWebDocs .pserr')).toHaveText('서버가 503로 답했습니다.');
  expect(fetched).toBe(1);
  await panel.locator('#psWebRefresh').click();
  await expect.poll(() => fetched).toBe(2);
  await expect(panel.locator('#psWebRefresh')).toBeEnabled();
  expect(await scrollWidth()).toBeLessThanOrEqual(NARROW);
  await shot(page, testInfo, 'web-docs');
  await page.setViewportSize({ width: 1280, height: 900 });
  await shot(page, testInfo, 'web-docs-wide');
  await page.setViewportSize({ width: NARROW, height: 844 });

  // Automatic checks: turning it on lists what was found first, and only the change is sent.
  await page.route('**/api/project-checks?*', (route) =>
    json(route, {
      branch: 'develop',
      checks: [
        { id: 'i', label: '의존성 설치', command: 'npm ci --no-audit --no-fund', dir: 'web' },
        { id: 'l', label: '린트', command: 'npm run lint -- --no-fix', dir: 'web' },
        { id: 't', label: '테스트', command: './mvnw -B -q -fae test', dir: '' },
      ],
      notes: [],
      error: null,
    }),
  );
  await panel.locator('#psVerify').fill('');
  await panel.locator('#psCheckGate').check();
  await expect(panel.locator('#psFound')).toContainText('./mvnw -B -q -fae test');
  await panel.locator('#psSave').click();
  await expect.poll(() => posts.length).toBe(5);
  expect(posts[4]).toMatchObject({ checkGate: 'true' });
  expect(posts[4]).not.toHaveProperty('docPaths');
  await expect(panel.locator('#psCheckGate')).toBeChecked();
  expect(await scrollWidth()).toBeLessThanOrEqual(NARROW);
  await panel.locator('#psCheckGate').scrollIntoViewIfNeeded();
  await shot(page, testInfo, 'auto-checks-narrow');

  // Code conventions: the draft is only a suggestion until it is loaded, edited and saved.
  await panel.locator('#psConvDraft').click();
  await expect(panel.locator('#psConvDraft')).toHaveText('초안 만드는 중');
  await expect(panel.locator('#psConvDraft')).toBeDisabled();
  draft = { ...draft, state: 'done', text: '# 코드 관례\n## 오류 처리\n- 업무 오류는 `BusinessException(ErrorCode)`으로 던진다 (예: `coupon/CouponService.java`)' };
  await panel.locator('#psConvFill').click({ timeout: 15_000 });
  await expect(panel.locator('#psConv')).toHaveValue(/BusinessException/);
  expect(posts).toHaveLength(5);
  await panel.locator('#psConv').fill('- 업무 오류는 BusinessException으로 던진다');
  await panel.locator('#psSave').click();
  await expect.poll(() => posts.length).toBe(6);
  expect(posts[5]).toMatchObject({ conventions: '- 업무 오류는 BusinessException으로 던진다' });
  expect(posts[5]).not.toHaveProperty('checkGate');
  await expect(panel.locator('#psConvChars')).toHaveText('32 / 6,000자');
  expect(await scrollWidth()).toBeLessThanOrEqual(NARROW);
  await panel.locator('#psConv').scrollIntoViewIfNeeded();
  await shot(page, testInfo, 'conventions-narrow');

  // 「닫기」 goes back to the section without the panel.
  await panel.getByRole('link', { name: '닫기' }).click();
  await expect(page).toHaveURL(/#s=projects$/);
  await expect(ui.locator('#projSettings')).toHaveCount(0);
  expect(errors).toEqual([]);
});
