import { test, expect } from '@playwright/test';
import { shot } from '../support/shot.ts';
import { collectConsoleErrors } from '../support/console.ts';
import { openScreen } from '../support/screen.ts';

// TC-058: releases, deployments, CI and issue candidates on the overview, against a stubbed /api/watch (the real one reads GitHub).
const at = new Date(Date.now() - 4 * 60_000).toISOString();
const project = (name: string, patch: object) => ({
  project: name,
  checkedAt: at,
  error: null,
  release: null,
  deployments: [],
  ci: [],
  unreadable: [],
  ...patch,
});
const candidate = (id: number, kind: string, title: string, body: string) => ({ id, project: 'acme/shop', kind, title, body, url: 'https://github.com/acme/shop', at });

test('TC-058 배포와 점검: 상태를 보고, 이슈 후보를 등록하거나 닫는다', { tag: ['@core'] }, async ({ page }, testInfo) => {
  const errors = collectConsoleErrors(page);
  const calls: string[] = [];
  let candidates = [
    candidate(3, 'deploy', '배포 실패 수정: production', '## 배경\n「production」 환경의 배포가 실패했습니다.'),
    candidate(2, 'ci', 'CI 실패 수정: ci (main)', '## 배경\n`main`에서 「ci」 실행이 실패했습니다.\n\n```text\nexpected 200, got 500\n```'),
    candidate(1, 'dependency', '보안 알림이 있는 의존성 2개 업데이트', '## 배경\n의존성에 고친 버전이 나온 보안 알림이 있습니다.'),
  ];
  const projects = [
    project('acme/shop', {
      release: { tag: 'v1.4.0', url: 'https://github.com/acme/shop/releases', at, unreleased: 3 },
      deployments: [{ environment: 'production', state: 'failed', url: null, sha: 'abcdef1234', at }],
      ci: [{ name: 'ci', branch: 'main', state: 'failed', url: 'https://github.com/acme/shop/actions', at }],
    }),
    project('acme/admin', { ci: [{ name: 'ci', branch: 'main', state: 'ok', url: 'https://github.com/acme/admin/actions', at }], unreadable: ['deployments'] }),
  ];
  await page.route('**/api/watch**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { enabled: true, projects, candidates } });
      return;
    }
    calls.push(path.replace('/api/watch', ''));
    const id = /candidates\/(\d+)/.exec(path)?.[1];
    candidates = candidates.filter((c) => String(c.id) !== id);
    await route.fulfill({ json: { ok: true, result: '처리했습니다.' } });
  });
  await openScreen(page, '/home');
  const card = page.locator('#homeWatchCard');
  await expect(card.getByText('릴리스 v1.4.0 · 이후 커밋 3개')).toBeVisible();
  await expect(card.getByText('배포 production 실패')).toBeVisible();
  await expect(card.getByText('토큰에 Deployments 읽기 권한을 추가하면 보입니다.')).toBeVisible();

  await card.getByText('CI 실패 수정: ci (main)').click();
  await expect(card.getByText('expected 200, got 500')).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await shot(page, testInfo, 'open');
  await card.locator('details[open]').getByRole('button', { name: '이슈로 등록하고 시작' }).click();
  await expect(card.getByText('CI 실패 수정: ci (main)')).toHaveCount(0);

  await card.getByText('보안 알림이 있는 의존성 2개 업데이트').click();
  await card.locator('details[open]').getByRole('button', { name: '닫기' }).click();
  await expect(card.getByText('이슈 후보 1건')).toBeVisible();
  await card.getByRole('button', { name: '지금 확인' }).click();
  await expect.poll(() => calls).toEqual(['/candidates/2/pick', '/candidates/1/dismiss', '/check']);

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await shot(page, testInfo, 'narrow');
  expect(errors).toEqual([]);
});
