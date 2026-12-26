import { test, expect, type Page, type Route } from '@playwright/test';
import { shot } from '../support/shot.ts';
import { collectConsoleErrors } from '../support/console.ts';
import { openScreen } from '../support/screen.ts';

// Chat while an issue is being worked on (3.10.0): the agent screen's 「대화」 tab on a page-level fake API
// (no Claude is started, the app's sessions never change).

const ID = 902;
const PROJECT = 'demo-user/alpha';
const NOW = new Date().toISOString();

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const session = (state: string) => ({
  id: ID,
  projectPath: PROJECT,
  issueNumber: 21,
  issueTitle: '주문 목록이 비면 오류가 난다',
  issueUrl: `https://github.com/${PROJECT}/issues/21`,
  defaultBranch: 'main',
  state,
  claudeSessionId: 'c-1',
  branchName: null,
  designText: null,
  changeSummary: null,
  commitSha: null,
  prUrl: null,
  lastError: null,
  feedbackRounds: 0,
  verifyRounds: 0,
  verifyResult: null,
  workType: 'fix',
  baseBranch: 'main',
  prNumber: null,
  headSha: null,
  pushedShas: '[]',
  prAutomation: false,
  ciState: null,
  ciSince: null,
  ciDetail: null,
  ciFixRounds: 0,
  reviewFixRounds: 0,
  syncRounds: 0,
  mergeManual: false,
  waitReason: null,
  mergedAt: null,
  mergeSha: null,
  mergeKind: null,
  mergeAttemptSha: null,
  mergeAttemptAt: null,
  mergeWaitSince: null,
  mergeGate: null,
  mergeAttemptKind: null,
  prOpenedAt: null,
  stacks: null,
  designCheck: null,
  createdAt: NOW,
  updatedAt: NOW,
  waiting: false,
  active: state !== 'DONE',
  pending: false,
});

async function fakeAgent(page: Page, state: string): Promise<string[]> {
  const sent: string[] = [];
  const active = state !== 'DONE';
  const run = { model: 'opus', effort: 'high', stage: 'FIX', startedAt: Date.now() - 20_000 };
  await page.route(/\/api\/agent\/overview(\?|$)/, (route) =>
    json(route, {
      enabled: true,
      busy: active,
      busyIds: active ? [ID] : [],
      concurrency: 1,
      slotIds: active ? [ID] : [],
      prIds: [],
      prAutomation: false,
      activeIds: active ? [ID] : [],
      activeRefs: active ? [`${PROJECT}#21`] : [],
      running: active ? { [ID]: run } : {},
      limit: { active: false, until: null, untilText: null, lastHitAt: null, message: null },
      activeId: active ? ID : null,
      activeState: active ? state : null,
      activeRef: active ? `${PROJECT}#21` : null,
      nextRef: null,
      subscribers: 0,
      sessions: [session(state)],
    }),
  );
  await page.route(new RegExp(`/api/agent/sessions/${ID}(\\?|$)`), (route) =>
    json(route, { session: session(state), events: [], busy: active, running: active ? run : null, reviews: [] }),
  );
  await page.route(new RegExp(`/api/agent/sessions/${ID}/chat(\\?|$)`), (route) =>
    json(route, {
      items: [
        { id: 1, from: 'user', text: '왜 OrderList를 고치나요?', at: NOW, status: 'delivered' },
        { id: 2, from: 'agent', text: '빈 목록 확인이 **거기에만** 없어서입니다. <img src=x onerror=alert(1)>', at: NOW, status: null },
        ...sent.map((text, i) => ({ id: 10 + i, from: 'user', text, at: NOW, status: 'waiting' })),
      ],
      delivery: active ? 'live' : null,
      hint: active ? '작업 중인 Claude에게 바로 전합니다. 하던 일의 다음 틈에 읽고 답합니다.' : '끝난 작업이라 말을 받지 않습니다.',
    }),
  );
  await page.route(new RegExp(`/api/agent/sessions/${ID}/message(\\?|$)`), (route) => {
    const text = new URLSearchParams(route.request().postData() ?? '').get('text') ?? '';
    if (text === '진행') {
      return json(route, { ok: false, result: '승인은 화면의 버튼을 써 주세요.', delivery: null });
    }
    sent.push(text);
    return json(route, { ok: true, result: `${PROJECT}#21: 작업 중인 Claude에게 바로 전합니다.`, delivery: 'live' });
  });
  return sent;
}

test('TC-056 작업 중 대화: 실행 중에 「말 걸기」로 묻고, 전달 상태와 답을 본다', { tag: ['@core'] }, async ({ page }, testInfo) => {
  const errors = collectConsoleErrors(page);
  const sent = await fakeAgent(page, 'FIXING');
  await openScreen(page, `/agent#s=${ID}`);
  await page.locator('#btnTalkOpen').click();
  const pane = page.locator('.pane[data-pane="chat"]');
  await expect(pane.locator('.talk-line')).toHaveCount(2);
  await expect(pane.locator('.talk-line.user').first()).toContainText('전함');
  await expect(pane.locator('.talk-line.agent')).toContainText('거기에만');
  await expect(pane.locator('.talk-line.agent img')).toHaveCount(0); // model text is escaped
  await expect(page.locator('#talkHint')).toContainText('다음 틈에 읽고 답합니다');
  await expect(page.locator('#btnTalk')).toBeDisabled();

  await page.locator('#talkIn').fill('로그도 한 줄 남겨 주세요');
  await page.locator('#talkIn').press('Enter');
  await expect(pane.locator('.talk-line')).toHaveCount(3);
  await expect(pane.locator('.talk-line').last()).toContainText('전달 대기');
  await expect(page.locator('#talkIn')).toHaveValue('');
  expect(sent).toEqual(['로그도 한 줄 남겨 주세요']);

  // Refused text stays in the box.
  await page.locator('#talkIn').fill('진행');
  await page.locator('#btnTalk').click();
  await expect(page.locator('#btnTalk')).toBeEnabled();
  await expect(page.locator('#talkIn')).toHaveValue('진행');
  await shot(page, testInfo, 'chat');

  await page.setViewportSize({ width: 390, height: 844 });
  const box = await page.locator('#btnTalk').boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await shot(page, testInfo, 'chat-390');
  expect(errors).toEqual([]);
});

test('TC-057 작업 중 대화: 끝난 작업은 대화만 보이고 입력을 받지 않는다', { tag: ['@core'] }, async ({ page }, testInfo) => {
  await fakeAgent(page, 'DONE');
  await openScreen(page, `/agent#s=${ID}`);
  await page.locator('.tab[data-p="chat"]').click();
  await expect(page.locator('.talk-line')).toHaveCount(2);
  await expect(page.locator('#talkIn')).toBeDisabled();
  await expect(page.locator('#talkHint')).toContainText('끝난 작업');
  await shot(page, testInfo, 'chat-closed');
});
