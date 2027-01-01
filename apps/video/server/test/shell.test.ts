import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PlanUsage } from '@forgestead/agent-core/api/usage.ts';
import { job } from '@forgestead/agent-core/jobs/schema.ts';
import { contrast, readTokenBlocks } from '@forgestead/agent-core/product/tokens.ts';
import { parseManifest, parseSearch, parseStatus } from '@forgestead/contract/parse.ts';
import { blockedOnPhone } from '@forgestead/contract/phone.ts';
import type { Status } from '@forgestead/contract/status.ts';
import { afterEach, expect, test } from 'bun:test';

import { episode } from '../src/db/schema.ts';
import { manifest } from '../src/shell/manifest.ts';
import { shellStatus } from '../src/shell/status.ts';
import { samplePlan } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';
import { client } from './support/http.ts';

let h: Harness;
afterEach(async () => {
  await h.close();
});

async function status(): Promise<Status> {
  const parsed = parseStatus(await (await client(h).get('/api/shell/status')).json());
  if (!parsed.ok) {
    throw new Error(parsed.problems.join('\n'));
  }
  return parsed.value;
}

test('소개서는 약속을 지키고, 폰에서 설정과 지우기를 막고 일은 연다', async () => {
  h = harness();
  const parsed = parseManifest(await (await client(h).get('/api/shell/manifest')).json());
  if (!parsed.ok) {
    throw new Error(parsed.problems.join('\n'));
  }
  expect(parsed.value).toMatchObject({ id: 'video', label: '영상', version: h.config.version });
  const blocked = (method: string, path: string): boolean => blockedOnPhone(parsed.value.phone, method, path);
  expect(blocked('PUT', '/api/settings/google')).toBe(true);
  expect(blocked('POST', '/api/youtube/disconnect')).toBe(true);
  expect(blocked('DELETE', '/api/projects/3')).toBe(true);
  expect(blocked('POST', '/api/system/restart')).toBe(true);
  expect(blocked('POST', '/api/projects')).toBe(false);
  expect(blocked('POST', '/api/projects/3/chat')).toBe(false);
  expect(blocked('POST', '/api/projects/3/stages/PLAN/approve')).toBe(false);
});

test('상태: 줄 선 작업, 승인을 기다리는 판, 답할 질문', async () => {
  h = harness();
  const p = h.projects.create('신제품 소개');
  h.assets.writeBrief(p.id, 'a.md', '설명');
  const job = h.stages.run(p.id, 'PLAN');
  expect((await status()).jobs).toMatchObject([
    { id: `job-${job.id}`, state: 'queued', place: '신제품 소개', href: `/projects/${p.id}/plan` },
  ]);

  h.stages.ask(p.id, 'PLAN', job.id, '대상 나이는?', '말투');
  const version = h.stages.save(p.id, 'PLAN', job.id, samplePlan(1, '첫 기획'));
  h.jobs.finish(job.id, 'DONE');
  const found = await status();
  expect(found.jobs).toEqual([]);
  expect(found.turns.map((t) => [t.title, t.ask, t.href]).sort()).toEqual([
    ['대상 나이는?', '질문 답하기', `/projects/${p.id}/plan`],
    ['신제품 소개 기획 v1', '기획 승인', `/projects/${p.id}/plan`],
  ]);
  // 판이 나온 것은 승인 차례로 알리므로 폰에 두 번 보내지 않는다
  expect(found.notices).toMatchObject([{ id: `job-${job.id}`, level: 'ok', push: null }]);

  h.stages.approve(p.id, 'PLAN', version.id);
  expect((await status()).turns.map((t) => t.ask)).toEqual(['질문 답하기']);
});

test('폰으로는 영상 생성과 업로드의 완료, 모든 실패만 보낸다', async () => {
  h = harness();
  const p = h.projects.create('운영체제');
  for (const [kind, state] of [
    ['MATERIAL', 'DONE'],
    ['EPISODE', 'DONE'],
    ['EPISODE', 'FAILED'],
    ['RENDER', 'DONE'],
    ['UPLOAD', 'DONE'],
  ] as const) {
    h.database.db
      .insert(job)
      .values({ scope: String(p.id), kind, title: kind, status: state, input: {}, finishedAt: new Date() })
      .run();
  }
  const { notices } = await status();
  expect(notices.flatMap((n) => (n.push === null ? [] : [n.title])).sort()).toEqual(['EPISODE 실패', 'RENDER 완료', 'UPLOAD 완료']);
});

test('상태: 강의는 사람이 보기로 한 것만 내 차례', async () => {
  h = harness();
  const p = h.projects.create('운영체제', { category: 'LECTURE' });
  const row = { projectId: p.id, goal: 'g', covers: [], targetSec: 180 };
  h.database.db
    .insert(episode)
    .values([
      { ...row, number: 1, title: '하나', status: 'WRITTEN' },
      { ...row, number: 2, title: '둘', status: 'UPLOADED', youtubeId: 'x', youtubePrivacy: 'private' },
      { ...row, number: 3, title: '셋', status: 'UPLOADED', youtubeId: 'y', youtubePrivacy: 'public' },
    ])
    .run();
  expect((await status()).turns).toMatchObject([{ title: '2편: 둘', ask: '영상 공개 확인', href: `/projects/${p.id}/upload` }]);
  h.projects.setLectureSettings(p.id, { approveScripts: true });
  expect((await status()).turns.map((t) => t.ask).sort()).toEqual(['대본 승인', '영상 공개 확인']);
});

test('프로젝트: 지금 단계와 다음 할 일. 작업이 돌면 시킬 일이 없고, 모두 끝나면 뺀다', async () => {
  h = harness();
  const p = h.projects.create('신제품 소개');
  const one = async () => (await status()).projects;
  expect(await one()).toMatchObject([
    {
      title: '신제품 소개',
      steps: ['자료', '기획', '대본', '제작', '공개 준비', '업로드'],
      step: 0,
      now: null,
      next: { text: '자료: 업로드 필요', href: `/projects/${p.id}/materials`, mine: true },
    },
  ]);
  h.assets.writeBrief(p.id, 'a.md', '설명');
  const job = h.stages.run(p.id, 'PLAN');
  expect(await one()).toMatchObject([{ step: 1, now: '기획 대기 중', next: null }]);
  h.stages.save(p.id, 'PLAN', job.id, samplePlan(1, '첫 기획'));
  h.jobs.finish(job.id, 'DONE');
  expect(await one()).toMatchObject([{ step: 1, next: { text: '기획 승인', mine: true } }]);

  const lecture = h.projects.create('운영체제', { category: 'LECTURE' });
  const row = { projectId: lecture.id, goal: 'g', covers: [], targetSec: 180, videoSec: 9 };
  h.database.db
    .insert(episode)
    .values({ ...row, number: 1, title: '하나', status: 'UPLOADED', youtubeId: 'x', youtubePrivacy: 'private' })
    .run();
  expect((await one())!.find((x) => x.title === '운영체제')).toMatchObject({ step: 4, next: { text: '영상 공개 확인' } });
  h.database.db.update(episode).set({ youtubePrivacy: 'public' }).run();
  expect((await one())!.map((x) => x.title)).toEqual(['신제품 소개']);
});

test('상태: 알고 있는 구독 사용률만 낸다', () => {
  h = harness();
  expect(shellStatus(h).usage).toBeUndefined();
  const at = '2026-12-23T00:00:00.000Z';
  const five = { percent: 30, resetsAt: at, resetsAtText: null };
  const plan: PlanUsage = { fiveHour: five, sevenDay: null, limits: [], fetchedAt: at, source: 'api' };
  expect(shellStatus({ ...h, plan: () => plan }).usage).toEqual({ at, windows: [{ id: '5h', percent: 30, resetsAt: at }] });
});

test('소개서의 포인트 색은 화면의 --accent 와 같고, 글자와 단추로 읽을 수 있다', () => {
  const blocks = readTokenBlocks(readFileSync(join(import.meta.dir, '../../web/src/styles/ui.css'), 'utf8'));
  for (const theme of ['dark', 'light'] as const) {
    const token = (name: string): string => blocks[theme].get(name) ?? '';
    expect(manifest('1.0.0').accent?.[theme]).toBe(token('--accent'));
    expect(contrast(token('--accent'), token('--surface'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(token('--accent'), token('--accent-ink'))).toBeGreaterThanOrEqual(theme === 'light' ? 4.5 : 3);
  }
});

test('검색: 프로젝트, 설명, 기획, 강의 편, 채팅을 찾아 그것을 여는 화면으로 보낸다', async () => {
  h = harness();
  const search = async (q: string) => {
    const parsed = parseSearch(await (await client(h).get(`/api/shell/search?q=${encodeURIComponent(q)}`)).json());
    if (!parsed.ok) {
      throw new Error(parsed.problems.join('\n'));
    }
    return parsed.value.hits.map((x) => [x.kind, x.title, x.place, x.href]).sort();
  };
  const p = h.projects.create('신제품 소개');
  h.assets.writeBrief(p.id, 'a.md', '스케줄러를 쉽게 설명한다');
  const job = h.stages.run(p.id, 'PLAN');
  h.stages.save(p.id, 'PLAN', job.id, { ...samplePlan(1, '첫 기획'), goal: '스케줄러 이해' });
  const lecture = h.projects.create('운영체제', { category: 'LECTURE' });
  h.database.db
    .insert(episode)
    .values({ projectId: lecture.id, goal: 'g', covers: ['CPU 스케줄러'], targetSec: 180, number: 1, title: '하나', status: 'PLANNED' })
    .run();
  h.chat.send(lecture.id, '스케줄러 편을 늘려 줘');

  expect(await search('스케줄러')).toEqual(
    [
      ['설명', 'a.md', '신제품 소개', `/projects/${p.id}/materials`],
      ['기획', '신제품 소개 기획 v1', '신제품 소개', `/projects/${p.id}/plan`],
      ['강의 영상', '1편: 하나', '운영체제', `/projects/${lecture.id}/lecture`],
      ['채팅', '스케줄러 편을 늘려 줘', '운영체제', `/projects/${lecture.id}/lecture#chat`],
    ].sort(),
  );
  expect(await search('신제품')).toContainEqual(['프로젝트', '신제품 소개', null, `/projects/${p.id}/materials`]);
});
