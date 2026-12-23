import { afterEach, describe, expect, test } from 'bun:test';

import { UsageLimitError } from '../src/agent/coding-agent.ts';
import { type AppDatabase, openMemoryDatabase } from '../src/db/open.ts';
import { IssueNotifier } from '../src/issue/notifier.ts';
import { Notifications } from '../src/notify/notifications.ts';
import { AlertService, errorText } from '../src/ops/alerts.ts';
import { UsageLog } from '../src/usage/usage-log.ts';

const databases: AppDatabase[] = [];
const memory = () => {
  const d = openMemoryDatabase();
  databases.push(d);
  return d;
};
afterEach(() => {
  for (const d of databases.splice(0)) {
    d.close();
  }
});

function setup() {
  const alerts: string[] = [];
  const notifications = new Notifications(memory().db);
  const notifier = new IssueNotifier({
    notifications,
    alerts: { alert: (context) => alerts.push(context) },
    usage: { limitUntilText: () => '14:20' },
  });
  return { notifier, alerts, notifications };
}

describe('이슈 알림', () => {
  test('알림함에 남긴다: 첫 줄이 제목, 나머지가 본문', () => {
    const { notifier, notifications } = setup();
    notifier.send('[이슈] 분석 시작: acme/shop#3 — 제목\n소스를 받습니다.');
    expect(notifications.recent()).toHaveLength(1);
    expect(notifications.recent()[0]).toMatchObject({ kind: 'issue', title: '분석 시작: acme/shop#3 — 제목', body: '소스를 받습니다.' });
  });

  test('한도 알림은 같은 초기화 시각에 한 번만', () => {
    const { notifier, notifications, alerts } = setup();
    const until = new Date(Date.UTC(2026, 10, 16, 5, 20));
    notifier.notifyLimit(new UsageLimitError('limit', until, 3));
    notifier.notifyLimit(new UsageLimitError('limit', new Date(until.getTime()), 5));
    expect(notifications.recent()).toHaveLength(1);
    expect(notifications.recent()[0]!.title).toContain('⚠ Claude 사용량 한도에 도달했습니다 (초기화 14:20).');
    expect(alerts).toEqual(['Claude 사용량 한도 (초기화 14:20)']);
    // 다음 한도 창은 다시 알린다
    notifier.notifyLimit(new UsageLimitError('limit', new Date(until.getTime() + 5 * 3_600_000), 1));
    expect(notifications.recent()).toHaveLength(2);
  });
});

describe('오류 알림', () => {
  test('알림함에 남기고 쿨다운 안의 것은 버린다', () => {
    const notifications = new Notifications(memory().db);
    let now = 1_800_000_000_000;
    const alerts = new AlertService(notifications, { now: () => now });
    alerts.alert('이슈 에이전트 acme/shop#3 분석 단계', new Error('git 실패'));
    alerts.alert('바로 뒤의 오류', new Error('x'));
    expect(notifications.recent().map((n) => n.title)).toEqual(['오류: 이슈 에이전트 acme/shop#3 분석 단계']);
    expect(notifications.recent()[0]).toMatchObject({ kind: 'system', level: 'err', body: 'Error: git 실패', link: '/settings#s=system' });
    now += 30 * 60_000;
    alerts.alert('쿨다운 뒤', 'boom');
    expect(notifications.recent()[0]!.title).toBe('오류: 쿨다운 뒤');
    expect(notifications.recent()[0]!.body).toBe('boom');
  });

  test('오류 글', () => {
    expect(errorText(new TypeError('나쁜 값'))).toBe('TypeError: 나쁜 값');
    expect(errorText('문자열')).toBe('문자열');
  });
});

describe('한도 표시', () => {
  test('걸린 적이 없으면 비어 있다', () => {
    const usage = new UsageLog(memory().db);
    expect(usage.limitUntilText()).toBeNull();
    expect(usage.limitInfo()).toEqual({ active: false, until: null, untilText: null, lastHitAt: null, message: null });
  });

  test('초기화 시각을 이 PC 의 시간대로', () => {
    let now = new Date(2026, 10, 16, 12, 1, 0).getTime();
    const usage = new UsageLog(memory().db, () => now);
    const until = new Date(2026, 10, 16, 14, 5, 0);
    usage.noteLimit(until, "You've hit your session limit");
    expect(usage.limitUntilText()).toBe('14:05');
    expect(usage.limitInfo()).toEqual({
      active: true,
      until: until.toISOString(),
      untilText: '14:05',
      lastHitAt: new Date(now).toISOString(),
      message: "You've hit your session limit",
    });
    now = until.getTime() + 1;
    expect(usage.limitInfo().active).toBe(false);
    expect(usage.limitInfo().untilText).toBe('14:05');
  });
});
