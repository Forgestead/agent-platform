import { readPace } from '@forgestead/agent-core/auto/pace.ts';
import { STATUS_PATH } from '@forgestead/contract/manifest.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import { NO_RULES, type PaceRules, type PaceView } from '../src/api/pace.ts';
import { IDLE_MS, Pacer } from '../src/pace/pacer.ts';
import { holdsOf, noteDay } from '../src/pace/rules.ts';
import { SettingsStore } from '../src/settings.ts';
import { ORIGIN, rig } from './support/rig.ts';

const NOW = new Date(2026, 11, 25, 12).getTime();
const usage = (five: number, week: number, now = NOW) => ({
  at: new Date(now).toISOString(),
  windows: [
    { id: '5h', percent: five, resetsAt: new Date(now + 3_600_000).toISOString() },
    { id: '7d', percent: week, resetsAt: new Date(now + 86_400_000).toISOString() },
  ] as const,
});
const rules = (patch: Partial<PaceRules>): PaceRules => ({ ...NO_RULES, ...patch });

describe('규칙', () => {
  const kinds = (patch: Partial<PaceRules>, more: Partial<Parameters<typeof holdsOf>[0]> = {}) => {
    const holds = holdsOf({ rules: rules(patch), usage: usage(60, 40), today: 12, working: new Set(), ...more });
    return [holds.dev?.kind, holds.research?.kind, holds.video?.kind];
  };

  test('정한 것이 없으면 막지 않는다', () => {
    expect(kinds({}, { working: new Set(['dev']) })).toEqual([undefined, undefined, undefined]);
  });

  test('일시정지와 사용량은 모두에 걸고, 사용량을 모르면 사용량으로는 막지 않는다', () => {
    expect(kinds({ paused: true })).toEqual(['paused', 'paused', 'paused']);
    expect(kinds({ fiveHour: 60 })).toEqual(['usage', 'usage', 'usage']);
    expect(kinds({ fiveHour: 61, daily: 13 })).toEqual([undefined, undefined, undefined]);
    expect(kinds({ daily: 12 })).toEqual(['usage', 'usage', 'usage']);
    expect(kinds({ fiveHour: 10, daily: 5 }, { usage: null, today: null })).toEqual([undefined, undefined, undefined]);
  });

  test('순서: 작업 중인 플랫폼보다 뒤에 있는 것만 기다린다', () => {
    const order = ['research', 'dev', 'video'] as const;
    expect(kinds({ order }, { working: new Set(['dev']) })).toEqual([undefined, undefined, 'order']);
    expect(kinds({ order }, { working: new Set(['research', 'dev']) })).toEqual(['order', undefined, 'order']);
    expect(kinds({ order })).toEqual([undefined, undefined, undefined]);
  });

  test('오늘 쓴 양: 그날 처음 본 값이 기준이고, 창이 초기화돼도 이어서 센다', () => {
    const one = noteDay(null, 30, NOW);
    const two = noteDay(one, 34, NOW);
    const reset = noteDay(two, 2, NOW);
    expect([one.used, two.used, reset.used]).toEqual([0, 4, 6]);
    expect(noteDay(reset, 5, NOW + 86_400_000)).toMatchObject({ used: 0, last: 5 });
  });
});

let close: () => Promise<void> = () => Promise.resolve();
afterEach(() => close());

test('화면에서 정하면 플랫폼이 읽는 파일에 바로 적고, 다시 켜도 남는다', async () => {
  const jobs: unknown[] = [];
  const status = () => ({
    contract: 1,
    health: { state: 'ok', message: null },
    turns: [],
    jobs,
    notices: [],
    usage: usage(20, 10, Date.now()),
  });
  const r = rig({ installed: ['dev'], read: (_port, path) => Promise.resolve(path === STATUS_PATH ? status() : null) });
  close = r.close;
  await r.pacer.open();
  await r.supervisor.start('dev');
  const put = (body: unknown) => r.call('/api/pace', { method: 'PUT', body: JSON.stringify(body), headers: { Origin: ORIGIN } });
  const view = async () => (await (await r.call('/api/pace')).json()) as PaceView;

  expect(await view()).toEqual({ rules: NO_RULES, holds: {}, today: null });
  expect((await r.call('/api/pace', { method: 'PUT', body: JSON.stringify(rules({ paused: true })) })).status).toBe(403);
  expect((await put({ paused: true, fiveHour: 0, daily: null, order: null })).status).toBe(400);
  expect((await put(rules({ order: ['dev', 'dev', 'video'] }))).status).toBe(400);

  expect((await put(rules({ paused: true }))).status).toBe(200);
  expect(readPace('video', r.runDir)).toMatchObject({ kind: 'paused' });
  r.settings.setEnabled('video', false);
  expect(r.settings.pace().paused).toBe(true);
  await r.settings.flush();
  expect(new SettingsStore(r.home).pace().paused).toBe(true);

  // Claude 를 쓰지 않는 일만 돌면 다음 순서가 기다리지 않는다
  const job = { id: 'j', title: '실험', href: '/', at: new Date().toISOString(), state: 'running', place: null };
  jobs.push({ ...job, claude: false });
  await put(rules({ order: ['dev', 'research', 'video'] }));
  expect(await view()).toMatchObject({ holds: {}, today: 0 });
  jobs.push({ ...job, id: 'k' });
  await r.pacer.refresh();
  expect(readPace('dev', r.runDir)).toBeNull();
  expect(readPace('research', r.runDir)).toMatchObject({ kind: 'order', text: '순서가 앞선 개발 플랫폼의 작업이 끝나면 이어 갑니다.' });
});

test('앞 순서의 작업과 작업 사이에 잠깐 비는 동안에는 끼어들지 않는다', async () => {
  const r = rig({ installed: ['dev'] });
  close = r.close;
  await r.supervisor.start('dev');
  let now = NOW;
  let working = true;
  const job = { id: 'j', title: '이슈', href: '/', at: new Date(NOW).toISOString(), state: 'running', place: null };
  const pacer = new Pacer({
    home: r.home,
    runDir: r.runDir,
    settings: r.settings,
    list: () => r.supervisor.list(),
    read: () =>
      Promise.resolve({ contract: 1, health: { state: 'ok', message: null }, turns: [], jobs: working ? [job] : [], notices: [] }),
    now: () => now,
  });
  await pacer.set(rules({ order: ['dev', 'research', 'video'] }));
  working = false;
  now += IDLE_MS - 1;
  await pacer.refresh();
  expect(pacer.view().holds.research?.kind).toBe('order');
  now += 1;
  await pacer.refresh();
  expect(pacer.view().holds).toEqual({});
  await pacer.close();
});
