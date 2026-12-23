import { afterEach, describe, expect, test } from 'bun:test';

import type { AssetView, BriefView, ProjectDetail, ProjectSummary } from '../src/api/types.ts';
import { tinyPdf, utf8 } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';
import { type Client, client } from './support/http.ts';

let h: Harness;

afterEach(async () => {
  await h.close();
});

async function body<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

async function reason(res: Response): Promise<string> {
  return (await body<{ ok: false; result: string }>(res)).result;
}

async function create(c: Client, input: Record<string, unknown>): Promise<ProjectDetail> {
  const res = await c.json('POST', '/api/projects', input);
  expect(res.status).toBe(201);
  return body<ProjectDetail>(res);
}

describe('프로젝트 설정 API(분류, 목표 길이)', () => {
  test('만들 때 분류와 목표 길이를 함께 준다. 주지 않으면 비어 있다', async () => {
    h = harness();
    const c = client(h);
    const talk = await create(c, { name: '사내 발표', category: 'TALK', targetSec: 600 });
    expect(talk.project).toMatchObject({ name: '사내 발표', category: 'TALK', targetSec: 600, settingsBlocked: null });
    const plain = await create(c, { name: '옛 방식' });
    expect(plain.project).toMatchObject({ category: null, targetSec: null });
    const list = await body<ProjectSummary[]>(await c.get('/api/projects'));
    expect(list.map((p) => [p.name, p.category, p.targetSec])).toEqual([
      ['옛 방식', null, null],
      ['사내 발표', 'TALK', 600],
    ]);
  });

  test('PATCH 는 준 칸만 고친다(이름만, 분류만, 목표 길이만, null 로 지우기)', async () => {
    h = harness();
    const c = client(h);
    const { project } = await create(c, { name: '처음', category: 'LECTURE', targetSec: 300 });
    const patch = async (input: Record<string, unknown>) => {
      const res = await c.json('PATCH', `/api/projects/${project.id}`, input);
      expect(res.status).toBe(200);
      return (await body<ProjectDetail>(res)).project;
    };
    expect(await patch({ name: '나중' })).toMatchObject({ name: '나중', category: 'LECTURE', targetSec: 300 });
    expect(await patch({ category: 'TALK' })).toMatchObject({ name: '나중', category: 'TALK', targetSec: 300 });
    expect(await patch({ targetSec: 1200 })).toMatchObject({ category: 'TALK', targetSec: 1200 });
    expect(await patch({ category: null, targetSec: null })).toMatchObject({ name: '나중', category: null, targetSec: null });
  });

  test('잘못된 값은 400: 없는 분류, 범위 밖의 길이, 빈 본문', async () => {
    h = harness();
    const c = client(h);
    const { project } = await create(c, { name: '검사' });
    const path = `/api/projects/${project.id}`;
    expect((await c.json('POST', '/api/projects', { name: 'x', category: 'VLOG' })).status).toBe(400);
    expect((await c.json('POST', '/api/projects', { name: 'x', targetSec: 30 })).status).toBe(400);
    expect((await c.json('PATCH', path, { category: 'VLOG' })).status).toBe(400);
    const short = await c.json('PATCH', path, { targetSec: 59 });
    expect(short.status).toBe(400);
    expect(await reason(short)).toContain('1분부터 60분');
    expect((await c.json('PATCH', path, { targetSec: 3601 })).status).toBe(400);
    expect((await c.json('PATCH', path, { targetSec: '600' })).status).toBe(400);
    const empty = await c.json('PATCH', path, {});
    expect(empty.status).toBe(400);
    expect(await reason(empty)).toContain('고칠 것');
    expect((await body<ProjectSummary[]>(await c.get('/api/projects'))).map((p) => p.name)).toEqual(['검사']);
  });

  test('단계 작업이 줄에 있거나 도는 중이면 분류와 목표 길이 바꾸기를 409 로 거절한다', async () => {
    h = harness();
    const c = client(h);
    const { project } = await create(c, { name: '도는 중', category: 'LECTURE', targetSec: 300 });
    h.assets.addBrief(project.id, '요청.md', utf8('# 요청'));
    const job = h.stages.run(project.id, 'PLAN');
    const detail = await body<ProjectDetail>(await c.get(`/api/projects/${project.id}`));
    expect(detail.project.settingsBlocked).toContain(`작업 #${job.id}`);
    const res = await c.json('PATCH', `/api/projects/${project.id}`, { targetSec: 600 });
    expect(res.status).toBe(409);
    expect(await reason(res)).toContain(`작업 #${job.id}`);
    // 이름은 바꿀 수 있다
    expect((await c.json('PATCH', `/api/projects/${project.id}`, { name: '새 이름' })).status).toBe(200);
    expect(h.projects.get(project.id)).toMatchObject({ name: '새 이름', category: 'LECTURE', targetSec: 300 });
  });
});

describe('코멘트 API(자료와 설명)', () => {
  test('PUT /api/assets/:id/comment 로 붙이고 고치고 비워서 지운다', async () => {
    h = harness();
    const c = client(h);
    const { project } = await create(c, { name: '코멘트' });
    const material = h.assets.addMaterial(project.id, 'a.pdf', tinyPdf());
    const brief = h.assets.writeBrief(project.id, '설명.md', '글');
    const put = (id: number, comment: unknown) => c.json('PUT', `/api/assets/${id}/comment`, { comment });

    const first = await put(material.id, ' 3장 그래프를 꼭 써 줘 ');
    expect(first.status).toBe(200);
    expect(await body<AssetView>(first)).toMatchObject({
      id: material.id,
      kind: 'MATERIAL',
      comment: '3장 그래프를 꼭 써 줘',
      status: 'NEW',
    });
    // 설명은 편집기용 글과 함께 돌려준다
    expect(await body<BriefView>(await put(brief.id, '참고만'))).toMatchObject({ id: brief.id, comment: '참고만', text: '글' });

    const detail = await body<ProjectDetail>(await c.get(`/api/projects/${project.id}`));
    expect(detail.materials[0]!.comment).toBe('3장 그래프를 꼭 써 줘');
    expect(detail.briefs[0]!.comment).toBe('참고만');
    expect((await body<BriefView>(await c.get(`/api/assets/${brief.id}`))).comment).toBe('참고만');

    expect((await body<AssetView>(await put(material.id, ''))).comment).toBeNull();
  });

  test('300자를 넘거나 글이 아니면 400, 없는 자료는 404', async () => {
    h = harness();
    const c = client(h);
    const { project } = await create(c, { name: '검사' });
    const brief = h.assets.writeBrief(project.id, '설명.md', '글');
    const long = await c.json('PUT', `/api/assets/${brief.id}/comment`, { comment: '가'.repeat(301) });
    expect(long.status).toBe(400);
    expect(await reason(long)).toContain('300자');
    expect((await c.json('PUT', `/api/assets/${brief.id}/comment`, { comment: 3 })).status).toBe(400);
    expect((await c.json('PUT', `/api/assets/${brief.id}/comment`, {})).status).toBe(400);
    expect((await c.json('PUT', '/api/assets/999/comment', { comment: '글' })).status).toBe(404);
  });
});
