import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import {
  cleanComment,
  COMMENT_MAX_CHARS,
  commentLength,
  TARGET_MAX_SEC,
  TARGET_MIN_SEC,
  TARGET_PRESET_MINUTES,
  targetRange,
  withinTarget,
} from '../src/api/limits.ts';
import { CATEGORIES, CATEGORY_LABELS } from '../src/api/stage-data.ts';
import type { RecordChange } from '../src/api/types.ts';
import { TransitionError } from '../src/stage/machine.ts';
import { tinyPdf, utf8 } from './support/fixtures.ts';
import { type Harness, harness } from './support/harness.ts';

let h: Harness;

afterEach(async () => {
  await h?.close();
});

describe('분류와 목표 길이의 상수', () => {
  test('분류는 강의와 발표, 라벨은 한 곳', () => {
    expect([...CATEGORIES]).toEqual(['LECTURE', 'TALK']);
    expect(CATEGORY_LABELS).toEqual({ LECTURE: '강의', TALK: '발표' });
  });

  test('목표 길이는 1~60분, 프리셋은 3, 5, 10, 15, 20, 30분', () => {
    expect(TARGET_MIN_SEC).toBe(60);
    // 대본을 save_script 한 번에 저장하는 동안의 상한(60분 = 내레이션 약 25,200자)
    expect(TARGET_MAX_SEC).toBe(60 * 60);
    expect([...TARGET_PRESET_MINUTES]).toEqual([3, 5, 10, 15, 20, 30]);
    expect(COMMENT_MAX_CHARS).toBe(300);
  });

  test('목표의 ±10% 안인지 본다(끝 값 포함)', () => {
    expect(targetRange(600)).toEqual({ min: 540, max: 660 });
    expect(withinTarget(540, 600)).toBe(true);
    expect(withinTarget(660, 600)).toBe(true);
    expect(withinTarget(539, 600)).toBe(false);
    expect(withinTarget(661, 600)).toBe(false);
    // 나누어떨어지지 않는 목표는 안쪽으로 맞춘다(95초: 85.5~104.5 -> 86~104)
    expect(targetRange(95)).toEqual({ min: 86, max: 104 });
  });

  test('코멘트 다듬기와 글자 수는 화면과 서버가 같은 함수를 쓴다', () => {
    expect(cleanComment('  말투는\n\n 이 글을   따라 줘 ')).toBe('말투는 이 글을 따라 줘');
    expect(cleanComment(' \n ')).toBe('');
    // 글자 수는 코드 포인트로 센다
    expect(commentLength('가나다')).toBe(3);
    expect(commentLength('😀😀')).toBe(2);
    expect(commentLength('  가  나  ')).toBe(3);
  });

  test('코멘트는 NFC 로 모아 세고, 제어 문자와 폭 없는 글자는 공백으로 본다', () => {
    // macOS 파일 이름에서 복사한 풀어쓴 한글(NFD)도 음절 하나를 한 글자로 센다
    const nfd = '가나다'.normalize('NFD');
    expect([...nfd].length).toBe(6);
    expect(cleanComment(nfd)).toBe('가나다');
    expect(commentLength('가'.repeat(150).normalize('NFD'))).toBe(150);
    // 폭 없는 글자(U+200B~200D, U+2060, U+FEFF), C0/C1 제어 문자(U+0085 포함)는 공백이 되어 모인다
    expect(cleanComment('표를​‍꼭\u0085\u0007써 줘⁠﻿')).toBe('표를 꼭 써 줘');
    // 보이는 글자가 없으면 빈 글(코멘트 없음)
    expect(cleanComment('​')).toBe('');
    expect(cleanComment('‌⁠﻿\u0000 \u0085')).toBe('');
  });
});

describe('프로젝트의 분류와 목표 길이', () => {
  test('만들 때 정하고, 정하지 않으면 비어 있다(옛 프로젝트와 같다)', () => {
    h = harness();
    const plain = h.projects.create('분류 없음');
    expect(plain).toMatchObject({ category: null, targetSec: null });
    const talk = h.projects.create('사내 발표', { category: 'TALK', targetSec: 600 });
    expect(talk).toMatchObject({ category: 'TALK', targetSec: 600 });
    expect(h.projects.summary(talk)).toMatchObject({ category: 'TALK', targetSec: 600, settingsBlocked: null });
    expect(h.projects.summary(plain)).toMatchObject({ category: null, targetSec: null });
  });

  test('만든 뒤에 이름, 분류, 목표 길이를 따로 바꾼다(주지 않은 것은 그대로)', () => {
    h = harness();
    const p = h.projects.create('처음', { category: 'LECTURE', targetSec: 300 });
    const changes: RecordChange[] = [];
    h.records.subscribe((c) => changes.push(c));
    expect(h.projects.update(p.id, { targetSec: 900 })).toMatchObject({ name: '처음', category: 'LECTURE', targetSec: 900 });
    expect(h.projects.update(p.id, { category: 'TALK' })).toMatchObject({ category: 'TALK', targetSec: 900 });
    expect(h.projects.update(p.id, { name: ' 나중 ' })).toMatchObject({ name: '나중', category: 'TALK', targetSec: 900 });
    // null 은 지운다: 분류 없음, Claude 가 정함
    expect(h.projects.update(p.id, { category: null, targetSec: null })).toMatchObject({ category: null, targetSec: null });
    expect(changes).toHaveLength(4);
    expect(changes[0]).toEqual({ projectId: p.id, what: 'project' });
  });

  test('분류가 아닌 값, 범위 밖의 목표 길이는 거부한다', () => {
    h = harness();
    const p = h.projects.create('검사');
    expect(() => h.projects.create('x', { category: 'VLOG' as never })).toThrow(InputError);
    expect(() => h.projects.update(p.id, { category: 'VLOG' as never })).toThrow('분류');
    expect(() => h.projects.update(p.id, { targetSec: 59 })).toThrow('1분');
    expect(() => h.projects.update(p.id, { targetSec: 60 * 60 + 1 })).toThrow('60분');
    expect(() => h.projects.update(p.id, { targetSec: 90.5 })).toThrow(InputError);
    expect(h.projects.update(p.id, { targetSec: 60 }).targetSec).toBe(60);
    expect(h.projects.update(p.id, { targetSec: 60 * 60 }).targetSec).toBe(60 * 60);
    // 거부된 만들기는 행을 남기지 않는다
    expect(h.projects.list().map((x) => x.name)).toEqual(['검사']);
  });

  test('단계 작업이 줄에 있거나 도는 동안에는 분류와 목표 길이를 바꾸지 못한다(이름은 된다)', () => {
    h = harness();
    const p = h.projects.create('도는 중', { category: 'LECTURE', targetSec: 300 });
    h.assets.addBrief(p.id, '요청.md', utf8('# 요청'));
    const job = h.stages.run(p.id, 'PLAN');
    expect(h.projects.summary(h.projects.get(p.id)).settingsBlocked).toContain(`작업 #${job.id}`);
    expect(() => h.projects.update(p.id, { targetSec: 600 })).toThrow(TransitionError);
    expect(() => h.projects.update(p.id, { category: 'TALK' })).toThrow(`작업 #${job.id}`);
    // 같은 값을 다시 보내는 것과 이름 바꾸기는 받는다
    expect(h.projects.update(p.id, { name: '새 이름', category: 'LECTURE', targetSec: 300 })).toMatchObject({
      name: '새 이름',
      targetSec: 300,
    });
    h.jobs.finish(job.id, 'FAILED');
    expect(h.projects.update(p.id, { targetSec: 600 }).targetSec).toBe(600);
  });

  test('자료 분석만 도는 동안에는 바꿀 수 있다', () => {
    h = harness();
    const p = h.projects.create('분석 중');
    const material = h.assets.addMaterial(p.id, 'a.pdf', tinyPdf());
    expect(h.jobs.find(material.jobId!)!.status).toBe('QUEUED');
    expect(h.projects.update(p.id, { category: 'TALK', targetSec: 180 })).toMatchObject({ category: 'TALK', targetSec: 180 });
  });
});
