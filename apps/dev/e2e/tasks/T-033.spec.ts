import { test, expect, type Frame, type Page, type Route } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import os from 'node:os';
import path from 'node:path';
import { shot } from '../support/shot.ts';
import { collectConsoleErrors } from '../support/console.ts';
import { openScreen } from '../support/screen.ts';

const TAG = { tag: ['@task:T-033'] };
const SAMPLE = 'qa-group/qa-sample';
const ALPHA = 'demo-user/alpha-service';
const ARCHIVE = 'demo-user/old-archive';
const BETA = 'demo-user/beta-web';
const REPO_ROOT = path.resolve(process.cwd(), '..');
const DAY_MS = 86_400_000;
const MIN_TOUCH_PX = 44;

type Issue = { iid: number; title: string; webUrl: string; labels: string[]; author: string; state: string | null; active: boolean; sessionId?: number; blocked?: string };
type Mock = { targets: string[]; starts: string[]; startResponse: { status: number; body: unknown } | null; requests: string[] };

function repo(p: string, over: Record<string, unknown> = {}) {
  return { path: p, defaultBranch: 'main', private: false, archived: false, fork: false,
    updatedAt: new Date(Date.now() - 3 * DAY_MS).toISOString(), webUrl: `https://github.com/${p}`, ...over };
}
const REPOS = [repo(ALPHA, { private: true }), repo(ARCHIVE, { archived: true }), repo(BETA)];

function issue(iid: number, title: string, over: Partial<Issue> = {}): Issue {
  return { iid, title, webUrl: `https://github.com/demo-user/x/issues/${iid}`, labels: [], author: 'demo-user', state: null, active: false, ...over };
}
const ISSUES: Record<string, Issue[]> = {
  [ALPHA]: [
    issue(12, '주문 목록 API 빈 페이지 오류', { labels: ['ai-fix', 'bug'] }),
    issue(9, '결제 취소 후 재고 복구 누락', { state: 'REVIEW_WAIT', active: true, sessionId: 7 }),
    issue(5, '외부 사용자가 올린 이슈', { labels: ['ai-fix'], author: 'someone', blocked: '신뢰 작성자가 아니라 처리하지 않습니다' }),
  ],
  [BETA]: [issue(31, '로그인 화면 포커스 순서', { labels: ['ai-fix'] }), issue(30, '다크 모드 대비')],
  [ARCHIVE]: [issue(2, '오타 수정')],
};

// Local home paths in /api/system/** and /api/usage become <repo> before the page renders them.
async function maskSystemPaths(page: Page): Promise<void> {
  const variants = [REPO_ROOT, REPO_ROOT.replace(/\\/g, '\\\\'), REPO_ROOT.replace(/\\/g, '/')];
  const generic = /[A-Za-z]:(?:\\\\|\\|\/)+Users(?:\\\\|\\|\/)+[^\\/"\s]+/g;
  await page.route(/\/api\/(system\/|usage)/, async (route: Route) => {
    const res = await route.fetch();
    let text = await res.text();
    for (const v of variants) text = text.split(v).join('<repo>');
    text = text.replace(generic, '<repo>');
    await route.fulfill({ response: res, body: text });
  });
}

async function expectNoAccountName(page: Page): Promise<void> {
  const account = os.userInfo().username.toLowerCase();
  // The name leaks through paths (/Users/<name>/…, /home/<name>/…, C:\\Users\\<name>\\…). Matching the bare word would
  // collide with page vocabulary when the account has a common name (CI's account is "runner" — the screens have a .runner class).
  const escaped = account.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const inPath = new RegExp(`[\\\\/]${escaped}(?:[\\\\/"'<\\s]|$)`);
  for (const frame of page.frames()) {
    const text = await frame.evaluate(() => document.documentElement.innerHTML);
    expect(text.toLowerCase()).not.toMatch(inPath);
  }
}

// Fakes repos, issue lists, targets and the start API. Nothing reaches the real target list.
async function mockIssueApi(page: Page): Promise<Mock> {
  const m: Mock = { targets: [SAMPLE], starts: [], startResponse: null, requests: [] };
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(/\/api\/issues-(repos|list|start|projects)(\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    m.requests.push(`${route.request().method()} ${url.pathname}`);
    if (url.pathname === '/api/issues-repos') return json(route, { ok: true, repos: REPOS, truncated: false, max: 50 });
    if (url.pathname === '/api/issues-projects') return json(route, { enabled: true, projects: m.targets.map((p) => ({ path: p })) });
    if (url.pathname === '/api/issues-list') {
      const project = url.searchParams.get('project') ?? '';
      const found = REPOS.find((r) => r.path === project);
      if (!found) return json(route, { ok: false, result: '조회할 수 없는 저장소입니다.' });
      return json(route, { ok: true, project, label: 'ai-fix', target: m.targets.includes(project), archived: found.archived, issues: ISSUES[project] ?? [] });
    }
    const body = route.request().postData() ?? '';
    m.starts.push(body);
    if (m.startResponse) return json(route, m.startResponse.body, m.startResponse.status);
    const params = new URLSearchParams(body);
    const project = params.get('project') ?? '';
    const added = !m.targets.includes(project);
    if (added) m.targets.push(project);
    return json(route, { ok: true, result: `${project}#${params.get('number')} 큐에 넣었습니다.`, added, ref: `${project}#${params.get('number')}` });
  });
  return m;
}

// The agent screen is a React screen drawn in the page (ui = the main frame); request routing stays on the page.
async function openPicker(ui: Frame): Promise<void> {
  await ui.locator('#btnNew').click();
  await ui.locator('#ntGithub').click();
  await expect(ui.locator('#ilPick')).toBeVisible();
}

async function openList(page: Page): Promise<Frame> {
  const ui = await openScreen(page, '/agent');
  await openPicker(ui);
  return ui;
}

const repoOption = (ui: Frame, name: string) => ui.locator('#ilRepo option', { hasText: name });

async function pickRepo(ui: Frame, name: string): Promise<void> {
  const value = await repoOption(ui, name).getAttribute('value');
  await ui.locator('#ilRepo').selectOption(value!);
  await expect(ui.locator('#ilist .irow').first()).toBeVisible();
}

async function expectNoOverflow(ui: Frame): Promise<void> {
  const over = await ui.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(0);
}

test('TC-031 ① 실제 서버 응답(토큰 없음): 토큰 안내·대상 ★·조회 실패 문구·닫으면 요청 없음', TAG, async ({ page }, testInfo) => {
  const errors = collectConsoleErrors(page);
  const requests: string[] = [];
  page.on('request', (r) => { if (/\/api\/issues-(list|repos|start)/.test(r.url())) requests.push(r.url()); });
  await maskSystemPaths(page);
  const ui = await openScreen(page, '/agent');
  await page.waitForLoadState('networkidle');
  expect(requests, '고르기를 열지 않은 동안 요청 없음').toHaveLength(0);
  await openPicker(ui);
  await expect(ui.locator('#ilNote')).toContainText('GitHub 토큰이 없습니다');
  await expect(repoOption(ui, SAMPLE)).toContainText('★');
  await shot(page, testInfo, 'repos-no-token');
  await expect(ui.locator('#ilist')).not.toContainText('불러오는 중');
  await expect(ui.locator('#ilist')).not.toHaveText('');
  await expect(ui.locator('.toast', { hasText: '대상 프로젝트가 없습니다' })).toHaveCount(0);
  await ui.locator('#ntInput').click();
  await expect(ui.locator('#ilPick')).toHaveCount(0);
  requests.length = 0;
  await page.waitForTimeout(2500); // proves that no request follows once it is closed
  expect(requests).toHaveLength(0);
  await expectNoAccountName(page);
  expect(errors).toEqual([]);
  await shot(page, testInfo, 'issue-lookup-failed-closed');
});

test('TC-031 ② 대상 아닌 저장소 시작: 상태·확인 문구·본문·★·blocked·진행 중', TAG, async ({ page }, testInfo) => {
  const errors = collectConsoleErrors(page);
  await maskSystemPaths(page);
  const mock = await mockIssueApi(page);
  const ui = await openList(page);
  await pickRepo(ui, 'alpha-service');
  const blocked = ui.locator('#ilist .irow', { hasText: '#5' });
  await expect(blocked).toContainText('처리 안 함');
  await expect(blocked).toContainText('신뢰 작성자');
  await expect(blocked.locator('button')).toHaveCount(0);
  await expect(ui.locator('#ilist .irow', { hasText: '#9' })).toContainText('작업 보기');
  await pickRepo(ui, 'beta-web');
  await expect(ui.locator('#ilStatus')).toContainText('대상 아님');
  let message = '';
  page.once('dialog', async (d) => { message = d.message(); await d.dismiss(); });
  await ui.locator('#ilist .irow', { hasText: '#31' }).locator('button').click();
  await expect.poll(() => message).toContain('지금 목록에 1건');
  expect(mock.starts, '취소하면 시작 요청 없음').toHaveLength(0);
  await shot(page, testInfo, 'confirm-dismissed');
  page.once('dialog', (d) => d.accept());
  await ui.locator('#ilist .irow', { hasText: '#31' }).locator('button').click();
  await expect.poll(() => mock.starts.length).toBe(1);
  expect(mock.starts[0]).toContain('project=demo-user%2Fbeta-web');
  expect(mock.starts[0]).toContain('number=31');
  await expect(repoOption(ui, 'beta-web')).toContainText('★');
  await expect(ui.locator('#ilMsg')).toContainText('큐에 넣었습니다');
  expect(errors).toEqual([]);
  await shot(page, testInfo, 'started-star-added');
});

test('TC-031 ③ 보관 저장소: 시작 버튼 비활성', TAG, async ({ page }, testInfo) => {
  await maskSystemPaths(page);
  await mockIssueApi(page);
  const ui = await openList(page);
  await pickRepo(ui, 'old-archive');
  await expect(ui.locator('#ilist .irow button').first()).toBeDisabled();
  await shot(page, testInfo, 'archived-disabled');
});

test('TC-031 ④ 시작 응답 ok:false: err 문구·★ 안 달림', TAG, async ({ page }, testInfo) => {
  await maskSystemPaths(page);
  const mock = await mockIssueApi(page);
  mock.startResponse = { status: 409, body: { ok: false, result: '이미 진행 중인 이슈입니다.', added: false } };
  const ui = await openList(page);
  await pickRepo(ui, 'beta-web');
  page.once('dialog', (d) => d.accept());
  await ui.locator('#ilist .irow', { hasText: '#31' }).locator('button').click();
  await expect(ui.locator('#ilMsg')).toContainText('이미 진행 중');
  await expect(ui.locator('#ilMsg')).toHaveClass(/err/);
  await expect(repoOption(ui, 'beta-web')).not.toContainText('★');
  await shot(page, testInfo, 'start-failed');
});

for (const width of [390, 768, 1440]) {
  test(`TC-031 ⑤ ${width}px 이슈 고르기: 가로 넘침 0, 좁으면 누르는 곳 44px`, TAG, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await maskSystemPaths(page);
    await mockIssueApi(page);
    const ui = await openList(page);
    await pickRepo(ui, 'alpha-service');
    await expect(ui.locator('#ilist .why')).toBeVisible();
    await expectNoOverflow(ui);
    if (width < 768) {
      const small = await ui.evaluate((min) => [...document.querySelectorAll('#ilPick button, #ilPick select')]
        .filter((e) => (e as HTMLElement).offsetParent !== null && !(e as HTMLButtonElement).disabled)
        .map((e) => ({ id: (e as HTMLElement).id || e.textContent?.trim().slice(0, 10), h: Math.round(e.getBoundingClientRect().height) }))
        .filter((x) => x.h < min), MIN_TOUCH_PX);
      expect(small).toEqual([]);
    }
    await expectNoAccountName(page);
    await shot(page, testInfo, 'issue-picker');
  });
}

test('TC-031 ⑥ 768px 작업 화면 가로 넘침 0', TAG, async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await maskSystemPaths(page);
  const ui = await openScreen(page, '/agent');
  await page.waitForLoadState('networkidle');
  await expectNoOverflow(ui);
  await shot(page, testInfo, 'page-closed-768');
});

// The task and the code conversation it started point at each other. The claude turn is faked (page.route); the folder is real.
test('작업에서 연 코드 대화: 보낸 요청에 세션이 붙고, 작업의 기록과 대화의 머리줄이 서로 잇는다', { tag: ['@task:T-033'] }, async ({ page, request }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const dir = mkdtempSync(join(tmpdir(), 'qa-code-'));
  const wid = (await (await request.post('/api/workspaces', { form: { path: dir, name: 'qa-code', mode: 'ask' } })).json()).id as number;
  try {
    const { sessions } = await (await request.get('/api/agent/overview')).json();
    const sid = sessions.find((s: { state: string }) => s.state === 'DESIGN_WAIT').id as number;
    let sent = false;
    const now = new Date().toISOString();
    const row = { workspaceId: wid, workspace: 'qa-code', id: 901, turns: 1, title: '설계대로 이어서', state: 'DONE', updatedAt: now };
    const turn = {
      id: 901, workspaceId: wid, threadId: 901, question: '설계대로 이어서', answerMd: '고쳤습니다.', state: 'DONE', claudeSessionId: null, model: null,
      lastError: null, turns: 1, inputTokens: 0, outputTokens: 0, elapsedMs: 1000, changed: null, origin: null, issueSessionId: sid, revertedAt: null,
      checkpoint: false, attachments: null, createdAt: now, startedAt: now, finishedAt: now, updatedAt: now, active: false,
    };
    // The seeded session has no design yet; the button needs one
    await page.route(new RegExp(`/api/agent/sessions/${sid}(\\?|$)`), async (r) => {
      const j = await (await r.fetch()).json();
      return r.fulfill({ json: { ...j, session: { ...j.session, designText: '## 수정 설계\n1. 기간 조건을 더합니다.' } } });
    });
    await page.route(`**/api/workspaces/of-issue/${sid}`, (r) => r.fulfill({ json: sent ? [row] : [] }));
    await page.route(`**/api/workspaces/${wid}/threads**`, (r) => r.fulfill({ json: sent ? [row] : [] }));
    await page.route('**/api/workspaces/threads/901**', (r) => r.fulfill({ json: { threadId: 901, workspaceId: wid, turns: [turn], liveId: 901, events: [], pending: [] } }));
    let form = new URLSearchParams();
    await page.route(`**/api/workspaces/${wid}/ask`, (r) => {
      form = new URLSearchParams(r.request().postData() ?? '');
      sent = true;
      return r.fulfill({ json: { ok: true, id: 901, threadId: 901 } });
    });

    const ui = await openScreen(page, `/agent#s=${sid}`);
    await expect(ui.locator('.scr-agent .detail h1')).toBeVisible();
    await expect(ui.locator('.tab[data-p="code"]')).toHaveCount(0);
    await ui.getByRole('button', { name: '코드에서 열기' }).click();
    await expect(page).toHaveURL(/\/workspace/);
    await expect(ui.locator('.scr-workspace .whead .wname')).toHaveText('qa-code');
    const input = ui.locator('#wsIn');
    await expect(input).toHaveValue(/에이전트 작업 기록입니다/);
    await input.press('Enter');
    await expect(ui.locator('#wsTask')).toBeVisible();
    expect(form.get('issueSessionId')).toBe(String(sid));

    await ui.locator('#wsTask').click();
    await expect(page).toHaveURL(new RegExp(`/agent#s=${sid}`));
    await ui.locator('.tab[data-p="code"]').click();
    await ui.locator('#codeThreads a', { hasText: '설계대로 이어서' }).click();
    await expect(page).toHaveURL(new RegExp(`/workspace#w=${wid}&t=901`));
    expect(errors).toEqual([]);
  } finally {
    await request.post(`/api/workspaces/${wid}/delete`);
    rmSync(dir, { recursive: true, force: true });
  }
});

const GLANCE_DESIGN = `## 작업 유형
feature — 주문 목록에 기간 조회를 더합니다.
## 원인
기능이 없습니다.
## 수정 설계
1. \`OrderMapper.xml\`에 기간 조건을 더합니다.
## 영향/위험
- 기존 조회 결과는 그대로입니다.
## 검증 방법
- \`./gradlew test\`
## 한눈에
### 결론
주문 목록에서 기간을 골라 필요한 주문만 볼 수 있게 합니다.
### 달라지는 점
- 보이는 주문 | 최근 100건만 | 고른 기간의 주문 전체
- 기간 선택 | 없음 | 오늘, 7일, 30일, 직접 입력
- 화면 주소 | \`/orders\` | \`/orders?from=…&to=…\`로 공유 가능
### 화면: 주문 목록
- 위 | 기간 선택 (새로) | 버튼 | 오늘, 7일, 30일, 직접 입력
- 왼쪽 | 상태 필터 | 목록 | 결제 완료, 배송 중, 취소
- 가운데 | 주문 표 | 표 | 주문 번호, 고객, 금액, 상태
- 오른쪽 | 기간 합계 (새로) | 차트 | 일별 주문 수
### 흐름
- 기간 선택 | OrderList.vue | 수정
- 조회 요청 | GET /api/orders | 수정
- 기간 검사 | OrderPeriod | 새로
- 주문 조회 | OrderMapper.xml | 수정
### 바뀌는 파일
- 서버 | OrderPeriod.java | 새로 | 시작일과 종료일을 검사합니다
- 서버 | OrderMapper.xml | 수정 | 기간 조건을 더합니다
- 화면 | src/views/OrderList.vue | 수정 | 기간 선택과 합계를 보여 줍니다
### 주의할 점
- 기간이 길면 응답이 커질 수 있어 1년까지만 받습니다.
## 확인 필요
### 종료일의 주문도 포함할까요?
사용자는 보통 종료일까지 포함한다고 생각합니다.
- 포함하기 (추천) | 종료일 23시 59분까지의 주문이 나옵니다
- 제외하기 | 종료일 0시 전까지의 주문만 나옵니다`;

// The design as tables, a sketch and choices. The approval request is faked (page.route): nothing starts.
test('설계안을 한눈에: 결론, 정할 것, 표와 스케치를 먼저 보이고, 고른 답을 승인과 함께 보낸다', { tag: ['@task:T-033'] }, async ({ page, request }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { sessions } = await (await request.get('/api/agent/overview')).json();
  const sid = sessions.find((s: { state: string }) => s.state === 'DESIGN_WAIT').id as number;
  await page.route(new RegExp(`/api/agent/sessions/${sid}(\\?|$)`), async (r) => {
    const j = await (await r.fetch()).json();
    return r.fulfill({ json: { ...j, session: { ...j.session, designText: GLANCE_DESIGN } } });
  });
  let sent = new URLSearchParams();
  await page.route('**/api/issues-reply', (r) => {
    sent = new URLSearchParams(r.request().postData() ?? '');
    return r.fulfill({ json: { result: '답변을 전달했습니다' } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const ui = await openScreen(page, `/agent#s=${sid}`);
  const design = ui.locator('#design');
  await expect(design.locator('.dz-top')).toContainText('기간을 골라');
  await expect(design.locator('.dz-top li')).toHaveText(['기능 추가', '새 파일 1개', '수정할 파일 2개']);
  await expect(design.locator('.dz-diff tbody tr')).toHaveCount(3);
  await expect(design.locator('.dz-flow > li')).toHaveCount(4);
  await expect(design.locator('.fold > summary')).toHaveText(['바뀌는 파일 3개', '단계별 자세한 설계', '영향/위험', '작업 유형', '원인', '검증 방법']);
  await expect(design).not.toContainText('| 새로 |');
  await expect(ui.locator('#aAsk')).toHaveCount(0);
  await expect(design.getByRole('radio', { name: /포함하기/ })).toBeChecked();
  await expectNoOverflow(ui);
  await shot(page, testInfo, 'design-glance-1440');
  for (const w of [1024, 390]) {
    await page.setViewportSize({ width: w, height: 900 });
    await expectNoOverflow(ui);
    await shot(page, testInfo, `design-glance-${w}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await design.getByRole('radio', { name: /제외하기/ }).check();
  await design.locator('.fold > summary').first().click();
  await expect(design.locator('.dz-files li')).toHaveCount(3);
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await shot(page, testInfo, 'design-glance-dark');
  await ui.locator('#btnApprove').click();
  await expect.poll(() => sent.get('text')).toBe('진행');
  expect(sent.get('note')).toBe('확인 필요에 대한 답:\n- 종료일의 주문도 포함할까요? → 제외하기');
  expect(errors).toEqual([]);
});
