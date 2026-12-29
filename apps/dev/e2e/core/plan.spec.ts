import { test, expect, type Page } from '@playwright/test';
import { shot } from '../support/shot.ts';
import { collectConsoleErrors } from '../support/console.ts';
import { openScreen } from '../support/screen.ts';

// TC-057: a plan in the task screen against a stubbed /api/plans (making a real plan needs Claude and GitHub).
type Issue = { title: string; body: string };
type State = 'DRAFTING' | 'REVIEW' | 'RUNNING' | 'PAUSED';

class Plans {
  state: State | null = null;
  note: string | null = null;
  goal = '';
  issues: Issue[] = [];
  readonly calls: string[] = [];

  row() {
    const going = this.state === 'RUNNING' || this.state === 'PAUSED';
    return {
      id: 1,
      project: 'acme/shop',
      title: '주문 목록 개선',
      state: this.state,
      note: this.note,
      held: false,
      finished: 0,
      total: this.issues.length,
      current: going ? (this.issues[0]?.title ?? null) : null,
      currentSession: going ? { id: 5, state: this.state === 'PAUSED' ? 'FAILED' : 'ANALYZING' } : null,
      sessionIds: going ? [5] : [],
      waiting: null,
      updatedAt: new Date().toISOString(),
    };
  }

  view() {
    const going = this.state === 'RUNNING' || this.state === 'PAUSED';
    return {
      ...this.row(),
      goal: this.goal,
      summary: this.issues.length > 0 ? '검색 조건을 먼저 만들고 다운로드가 그 조건을 씁니다.' : '',
      jobId: 7,
      createdAt: new Date().toISOString(),
      issues: this.issues.map((i, n) => ({
        id: n + 1,
        ...i,
        state: going && n === 0 ? 'RUNNING' : 'WAITING',
        number: going && n === 0 ? 31 : null,
        url: going && n === 0 ? 'https://github.com/acme/shop/issues/31' : null,
        session: going && n === 0 ? { id: 5, state: this.state === 'PAUSED' ? 'FAILED' : 'ANALYZING', prUrl: null } : null,
      })),
    };
  }

  async install(page: Page): Promise<void> {
    await page.route('**/api/issues-projects', (route) => route.fulfill({ json: { enabled: true, projects: [{ path: 'acme/shop' }] } }));
    await page.route('**/api/plans**', async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (req.method() === 'GET') {
        const body = path === '/api/plans' ? { enabled: true, projects: ['acme/shop'], plans: this.state === null ? [] : [this.row()] } : this.view();
        await route.fulfill({ json: body });
        return;
      }
      this.calls.push(path.replace('/api/plans', ''));
      if (path === '/api/plans') {
        this.goal = new URLSearchParams(req.postData() ?? '').get('goal') ?? '';
        this.state = 'DRAFTING';
        await route.fulfill({ json: { ok: true, result: '이슈로 나누기를 요청했습니다.', id: 1 } });
        return;
      }
      if (path.endsWith('/issues')) {
        this.issues = (req.postDataJSON() as { issues: Issue[] }).issues;
      } else if (path.endsWith('/approve') || path.endsWith('/resume')) {
        this.state = 'RUNNING';
        this.note = null;
      }
      await route.fulfill({ json: { ok: true, result: '저장했습니다.' } });
    });
  }
}

test('TC-057 계획: 목표를 나누고, 고쳐서 승인하고, 멈춘 계획을 이어서 진행한다', { tag: ['@core'] }, async ({ page }, testInfo) => {
  const errors = collectConsoleErrors(page);
  const plans = new Plans();
  await plans.install(page);
  await openScreen(page, '/agent');
  await page.locator('#ntText').fill('주문 목록에서 기간으로 찾고 엑셀로 받는다');
  await page.locator('#ntGo').click();
  await expect(page).toHaveURL(/\/agent#p=1$/);
  await expect(page.getByText('저장소를 조사해 이슈로 나누는 중입니다')).toBeVisible();

  plans.state = 'REVIEW';
  plans.issues = [
    { title: '엑셀 다운로드 추가', body: '## 할 일\n- 지금 조건 그대로 내려받기' },
    { title: '기간 검색 추가', body: '## 할 일\n- 시작일과 종료일' },
  ];
  // The old address of the plan screen (notification links) opens the same plan.
  await page.goto('/plan#p=1');
  await expect(page).toHaveURL(/\/agent#p=1$/);
  const screen = page.locator('.scr-agent');
  await expect(screen.getByRole('heading', { name: '주문 목록 개선' })).toBeVisible();
  await expect(screen.getByRole('link', { name: '조사 내용 보기' })).toHaveAttribute('href', /\/research#r=7$/);
  await shot(page, testInfo, 'review');

  // An unsaved edit is saved before the approval.
  await screen.getByRole('button', { name: '수정', exact: true }).click();
  await screen.getByRole('button', { name: '아래로' }).first().click();
  await screen.getByLabel('이슈 1 제목').fill('기간 검색 조건 추가');
  await shot(page, testInfo, 'edit');
  await screen.locator('#planApprove').click();
  await expect(screen.getByText('GitHub #31')).toBeVisible();
  expect(plans.calls).toEqual(['', '/1/issues', '/1/approve']);
  expect(plans.issues.map((i) => i.title)).toEqual(['기간 검색 조건 추가', '엑셀 다운로드 추가']);
  await expect(screen.getByRole('link', { name: '진행 보기' })).toHaveAttribute('href', /\/agent#s=5$/);
  await shot(page, testInfo, 'running');

  // A stopped plan says why and goes on.
  plans.state = 'PAUSED';
  plans.note = '#31 이슈 실패: 검증을 통과하지 못했습니다';
  await page.reload();
  await expect(screen.getByText(plans.note)).toBeVisible();
  await expect(screen.getByRole('button', { name: '이 이슈 건너뛰기' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, testInfo, 'paused-narrow');
  await screen.getByRole('button', { name: '이어서 진행' }).click();
  await expect(screen.getByRole('button', { name: '일시정지', exact: true })).toBeVisible();
  // The overview shows the plan too.
  await openScreen(page, '/home');
  await expect(page.locator('#homePlanCard').getByText('주문 목록 개선')).toBeVisible();
  expect(errors).toEqual([]);
});
