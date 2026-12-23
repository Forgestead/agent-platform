import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import { COMMENT_MAX_CHARS } from '../src/api/limits.ts';
import type { RecordChange } from '../src/api/types.ts';
import { NO_NOTES_MESSAGE } from '../src/asset/asset-service.ts';
import { buildPptx, PNG_BYTES, tinyPdf, utf8 } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';

let h: Harness;

afterEach(async () => {
  await h.close();
});

function projectDir(id: number): string {
  return join(h.home, 'projects', String(id));
}

describe('자료 올리기', () => {
  test('파일을 materials/ 에 두고 자료 분석 작업을 접수한다', () => {
    h = harness();
    const p = h.projects.create('자료');
    const row = h.assets.addMaterial(p.id, '기획서.pdf', tinyPdf(['a', 'b']));
    expect(row).toMatchObject({ kind: 'MATERIAL', file: '기획서.pdf', mime: 'application/pdf', pages: 2, status: 'NEW' });
    expect(readFileSync(join(projectDir(p.id), 'materials', '기획서.pdf'))).toEqual(Buffer.from(tinyPdf(['a', 'b'])));
    const job = h.jobs.find(row.jobId!)!;
    expect(job).toMatchObject({ kind: 'MATERIAL', scope: String(p.id), title: '자료 분석: 기획서.pdf', status: 'QUEUED' });
    expect(job.input).toEqual({ assetId: row.id });
  });

  test('PPTX 는 슬라이드 글을 <파일>.pptx.md 로 함께 두고 슬라이드 수를 쪽 수로', () => {
    h = harness();
    const p = h.projects.create('PPTX');
    const row = h.assets.addMaterial(
      p.id,
      'deck.pptx',
      buildPptx([{ paragraphs: [['첫 장']], notes: ['노트'] }, { paragraphs: [['둘']] }]),
    );
    expect(row.pages).toBe(2);
    expect(row.extractedFile).toBe('materials/deck.pptx.md');
    const md = readFileSync(join(projectDir(p.id), 'materials', 'deck.pptx.md'), 'utf8');
    expect(md).toContain('## 슬라이드 1');
    expect(md).toContain('> 노트');
  });

  test('깨진 PPTX 는 저장하지 않는다', () => {
    h = harness();
    const p = h.projects.create('깨진');
    const broken = buildPptx([{ paragraphs: [['a']] }]);
    broken[broken.length - 10] = 0xff; // 중앙 디렉터리 끝을 망가뜨린다
    const truncated = broken.slice(0, broken.length - 30);
    expect(() => h.assets.addMaterial(p.id, 'x.pptx', truncated)).toThrow(InputError);
    expect(existsSync(join(projectDir(p.id), 'materials', 'x.pptx'))).toBe(false);
    expect(h.assets.list(p.id)).toEqual([]);
  });

  test('같은 이름은 번호를 붙인다', () => {
    h = harness();
    const p = h.projects.create('겹침');
    h.assets.addMaterial(p.id, 'a.png', PNG_BYTES);
    expect(h.assets.addMaterial(p.id, 'a.png', PNG_BYTES).file).toBe('a (2).png');
  });

  test('다시 분석은 실패·완료한 자료만, 앞 분석을 지우고 새 작업', () => {
    h = harness();
    const p = h.projects.create('다시');
    const row = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    expect(() => h.assets.retry(row.id)).toThrow('이미 분석');
    h.queue.abort(row.jobId!);
    h.assets.finishFromJob(h.jobs.find(row.jobId!)!);
    expect(h.assets.get(row.id)).toMatchObject({ status: 'FAILED', error: '분석을 중단했습니다.' });
    const again = h.assets.retry(row.id);
    expect(again.jobId).not.toBe(row.jobId);
    expect(h.assets.get(row.id)).toMatchObject({ status: 'NEW', analysis: null, error: null });
  });

  test('작업이 분석을 남기지 않고 끝나면 실패, 남겼으면 완료', () => {
    h = harness();
    const p = h.projects.create('끝');
    const a = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    const b = h.assets.addMaterial(p.id, 'b.pdf', tinyPdf());
    h.assets.saveNotes(a.id, { summary: '요약', keyPoints: ['핵심'], usefulSpots: [] });
    h.jobs.finish(a.jobId!, 'DONE');
    h.jobs.finish(b.jobId!, 'DONE');
    h.assets.finishFromJob(h.jobs.find(a.jobId!)!);
    h.assets.finishFromJob(h.jobs.find(b.jobId!)!);
    expect(h.assets.get(a.id).status).toBe('DONE');
    expect(h.assets.get(b.id)).toMatchObject({ status: 'FAILED', error: NO_NOTES_MESSAGE });
  });

  test('지우면 파일과 추출한 텍스트을 지우고 분석 작업을 멈춘다', () => {
    h = harness();
    const p = h.projects.create('지우기');
    const row = h.assets.addMaterial(p.id, 'deck.pptx', buildPptx([{ paragraphs: [['a']] }]));
    h.assets.remove(row.id);
    expect(existsSync(join(projectDir(p.id), 'materials', 'deck.pptx'))).toBe(false);
    expect(existsSync(join(projectDir(p.id), 'materials', 'deck.pptx.md'))).toBe(false);
    expect(h.jobs.find(row.jobId!)!.status).toBe('ABORTED');
  });
});

describe('설명', () => {
  test('올린 .md 는 briefs/ 에, 편집기로 쓴 글도 briefs/ 에(확장자 없으면 .md)', () => {
    h = harness();
    const p = h.projects.create('설명');
    const up = h.assets.addBrief(p.id, '요청.md', utf8('# 요청\n짧게'));
    expect(up).toMatchObject({ kind: 'BRIEF', file: '요청.md', mime: 'text/markdown', status: 'DONE', jobId: null });
    const written = h.assets.writeBrief(p.id, '메모', '대상은 신입 개발자');
    expect(written.file).toBe('메모.md');
    expect(readFileSync(join(projectDir(p.id), 'briefs', '메모.md'), 'utf8')).toBe('대상은 신입 개발자');
    const txt = h.assets.writeBrief(p.id, '노트.txt', '글');
    expect(txt.mime).toBe('text/plain');
  });

  test('고치면 같은 파일에 쓰고, 편집기용 글을 돌려준다', () => {
    h = harness();
    const p = h.projects.create('고치기');
    const row = h.assets.writeBrief(p.id, '설명.md', '처음');
    h.assets.updateBrief(row.id, '나중');
    expect(h.assets.brief(row.id).text).toBe('나중');
    expect(() => h.assets.updateBrief(row.id, '   ')).toThrow('비어');
  });

  test('설명은 분석하지 않고, 자료는 설명처럼 고치지 않는다', () => {
    h = harness();
    const p = h.projects.create('구분');
    const brief = h.assets.writeBrief(p.id, '설명.md', '글');
    const material = h.assets.addMaterial(p.id, 'a.png', PNG_BYTES);
    expect(() => h.assets.retry(brief.id)).toThrow('설명은 분석하지 않습니다');
    expect(() => h.assets.updateBrief(material.id, '글')).toThrow('설명만');
  });
});

describe('코멘트(자료와 설명에 사람이 붙이는 짧은 글)', () => {
  test('자료와 설명 모두에 붙이고, 고치고, 비우면 지운다', () => {
    h = harness();
    const p = h.projects.create('코멘트');
    const material = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    const brief = h.assets.writeBrief(p.id, '설명.md', '글');
    expect(h.assets.view(material).comment).toBeNull();
    const changes: RecordChange[] = [];
    h.records.subscribe((c) => changes.push(c));
    expect(h.assets.setComment(material.id, '3장 그래프를 꼭 써 줘').comment).toBe('3장 그래프를 꼭 써 줘');
    expect(h.assets.setComment(brief.id, '참고만').comment).toBe('참고만');
    expect(h.assets.view(h.assets.get(material.id)).comment).toBe('3장 그래프를 꼭 써 줘');
    expect(h.assets.brief(brief.id).comment).toBe('참고만');
    expect(h.assets.setComment(material.id, '2쪽만').comment).toBe('2쪽만');
    expect(h.assets.setComment(material.id, '   ').comment).toBeNull();
    expect(h.assets.get(material.id).comment).toBeNull();
    expect(changes).toEqual([
      { projectId: p.id, what: 'asset', id: material.id },
      { projectId: p.id, what: 'asset', id: brief.id },
      { projectId: p.id, what: 'asset', id: material.id },
      { projectId: p.id, what: 'asset', id: material.id },
    ]);
  });

  test('앞뒤 공백을 떼고 줄바꿈과 이어진 공백은 한 칸으로 모은다(프롬프트의 한 줄)', () => {
    h = harness();
    const p = h.projects.create('한 줄');
    const brief = h.assets.writeBrief(p.id, '설명.md', '글');
    expect(h.assets.setComment(brief.id, '  말투는\n\n  이 글을   따라 줘 ').comment).toBe('말투는 이 글을 따라 줘');
  });

  test('풀어쓴 한글은 모아서 저장하고, 보이는 글자가 없는 코멘트(폭 없는 글자뿐)는 지운다', () => {
    h = harness();
    const p = h.projects.create('정규화');
    const brief = h.assets.writeBrief(p.id, '설명.md', '글');
    const nfd = '가'.repeat(300).normalize('NFD');
    expect(h.assets.setComment(brief.id, nfd).comment).toBe('가'.repeat(300));
    expect(h.assets.setComment(brief.id, '​').comment).toBeNull();
    expect(h.assets.get(brief.id).comment).toBeNull();
  });

  test('300자까지 받는다(글자 수는 코드 포인트로 센다)', () => {
    h = harness();
    const p = h.projects.create('길이');
    const brief = h.assets.writeBrief(p.id, '설명.md', '글');
    expect(COMMENT_MAX_CHARS).toBe(300);
    expect(h.assets.setComment(brief.id, '😀'.repeat(300)).comment).toBe('😀'.repeat(300));
    expect(() => h.assets.setComment(brief.id, '가'.repeat(301))).toThrow(InputError);
    expect(() => h.assets.setComment(brief.id, '가'.repeat(301))).toThrow('300자');
    expect(h.assets.get(brief.id).comment).toBe('😀'.repeat(300));
  });

  test('코멘트를 바꿔도 다시 분석하지 않고, 다시 분석해도 코멘트는 남는다', () => {
    h = harness();
    const p = h.projects.create('분석과 코멘트');
    const material = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    h.assets.saveNotes(material.id, { summary: '요약', keyPoints: ['핵심'], usefulSpots: [] });
    h.jobs.finish(material.jobId!, 'DONE');
    h.assets.finishFromJob(h.jobs.find(material.jobId!)!);
    const before = h.jobs.list({ scope: String(p.id) }).length;
    const row = h.assets.setComment(material.id, '2쪽 표를 꼭 써 줘');
    expect(row).toMatchObject({ status: 'DONE', jobId: material.jobId });
    expect(row.analysis).not.toBeNull();
    expect(h.jobs.list({ scope: String(p.id) })).toHaveLength(before);
    expect(h.assets.retry(material.id)).toMatchObject({ status: 'NEW', analysis: null, comment: '2쪽 표를 꼭 써 줘' });
  });
});
