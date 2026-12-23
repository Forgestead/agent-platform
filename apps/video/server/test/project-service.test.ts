import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import type { RecordChange } from '../src/api/types.ts';
import { NotFoundError } from '../src/errors.ts';
import { tinyPdf, utf8 } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';

let h: Harness;

afterEach(async () => {
  await h.close();
});

describe('프로젝트', () => {
  test('만들면 홈 아래 projects/<id>/ 에 materials·briefs·outputs 폴더가 생긴다', () => {
    h = harness();
    const changes: RecordChange[] = [];
    h.records.subscribe((c) => changes.push(c));
    const p = h.projects.create('  Bun   소개 영상 ');
    expect(p.name).toBe('Bun 소개 영상');
    expect(p.folder).toBe(`projects/${p.id}`);
    expect(p.stage).toBe('MATERIAL');
    for (const sub of ['materials', 'briefs', 'outputs']) {
      expect(existsSync(join(h.home, 'projects', String(p.id), sub))).toBe(true);
    }
    expect(changes).toEqual([{ projectId: p.id, what: 'project' }]);
  });

  test('이름이 비었거나 80자를 넘으면 거부한다', () => {
    h = harness();
    expect(() => h.projects.create('  ')).toThrow(InputError);
    expect(() => h.projects.create('가'.repeat(81))).toThrow('80자');
  });

  test('목록 요약: 단계, 자료 수, 검토 대기, 열린 질문, 도는 작업', () => {
    h = harness();
    const p = h.projects.create('요약');
    h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    h.assets.addBrief(p.id, '설명.md', utf8('# 설명'));
    const [summary] = h.projects.list();
    expect(summary).toMatchObject({
      id: p.id,
      name: '요약',
      stage: 'MATERIAL',
      folderMissing: false,
      materials: { total: 1, done: 0, analyzing: 1, failed: 0 },
      briefs: 1,
      reviewPending: false,
      openQuestions: 0,
      stages: { PLAN: null, SCRIPT: null, SCENES: null },
      activeJob: { kind: 'MATERIAL', status: 'QUEUED' },
    });
  });

  test('폴더가 없어지면 목록에 표시한다', () => {
    h = harness();
    const p = h.projects.create('사라진 폴더');
    rmSync(join(h.home, p.folder), { recursive: true });
    expect(h.projects.list()[0]!.folderMissing).toBe(true);
  });

  test('이름 바꾸기와 지우기(작업 중단, 폴더 지우기)', () => {
    h = harness();
    const p = h.projects.create('처음');
    expect(h.projects.rename(p.id, '나중').name).toBe('나중');
    const material = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    h.projects.remove(p.id);
    expect(h.jobs.find(material.jobId!)!.status).toBe('ABORTED');
    expect(existsSync(join(h.home, p.folder))).toBe(false);
    expect(() => h.projects.get(p.id)).toThrow(NotFoundError);
    expect(h.projects.list()).toEqual([]);
  });
});
