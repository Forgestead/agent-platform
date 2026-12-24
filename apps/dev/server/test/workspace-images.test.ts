import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import { result } from './support/issue-harness.ts';
import { type WorkspaceHarness, workspaceHarness } from './support/workspace-harness.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const DAY = 24 * 60 * 60 * 1000;

let h: WorkspaceHarness;

afterEach(() => {
  h?.close();
});

/** 요청 하나를 끝까지 돌린다. */
async function ask(ws: number, question: string, threadId: number | null, images: readonly string[] = []) {
  h.agent.script.push(result('봤습니다'));
  const t = h.service.submit(ws, question, threadId, null, images);
  await h.settle();
  return h.turn(t.id);
}

const dirOf = (turnId: number) => join(h.attachRoot, String(turnId));

describe('작업 공간 요청의 첨부 이미지', () => {
  test('요청 폴더로 옮기고, 경로를 프롬프트에 적고, 그 폴더만 읽게 연다', async () => {
    h = workspaceHarness();
    const w = await h.register('app');
    const t = await ask(w.id, '이 화면 고쳐 줘', null, [h.service.stageAttachment(PNG), h.service.stageAttachment(PNG)]);
    expect([t.question, t.attachments]).toEqual(['이 화면 고쳐 줘', '1.png,2.png']);
    const req = h.agent.requests[0]!;
    expect(req.prompt).toContain(`- ${join(dirOf(t.id), '2.png').replaceAll('\\', '/')}`);
    expect(req.readDirs).toEqual([dirOf(t.id)]);
    expect(h.log(t.id)).toContain('INFO 첨부 이미지 2개');
    expect(h.service.attachmentFile(t.id, '../1.png')).toBeNull();
  });

  test('이어진 요청은 같은 대화의 앞 이미지도 읽을 수 있고, 다른 대화의 것은 읽지 못한다', async () => {
    h = workspaceHarness();
    const w = await h.register('app');
    const first = await ask(w.id, '이 화면', null, [h.service.stageAttachment(PNG)]);
    const next = await ask(w.id, '아까 화면 다시', first.threadId);
    expect(next.attachments).toBeNull();
    expect(h.agent.requests[1]!.readDirs).toEqual([dirOf(first.id)]);
    expect(h.agent.requests[1]!.prompt).toBe('아까 화면 다시');
    await ask(w.id, '다른 대화', null);
    expect(h.agent.requests[2]!.readDirs).toEqual([]);
  });

  test('없는 이미지면 요청을 받지 않고, 옮기지 못하면 요청이 남지 않는다', async () => {
    h = workspaceHarness();
    const w = await h.register('app');
    expect(() => h.service.submit(w.id, '이 화면', null, null, ['00000000-0000-0000-0000-000000000000.png'])).toThrow(InputError);
    const name = h.service.stageAttachment(PNG);
    // 확인과 옮기기 사이에 파일이 없어진 때
    const insert = h.store.insert.bind(h.store);
    h.store.insert = (t) => {
      rmSync(join(h.attachRoot, 'tmp', name));
      return insert(t);
    };
    expect(() => h.service.submit(w.id, '이 화면', null, null, [name])).toThrow('첨부 저장 실패');
    expect(h.store.findActive()).toEqual([]);
    expect(h.service.threads(w.id, 10)).toEqual([]);
    expect(h.agent.requests).toEqual([]);
  });

  test('대화가 끝나고 보관 기간이 지나면 파일과 표시를 지운다. 이으면 기간이 밀린다', async () => {
    h = workspaceHarness();
    const w = await h.register('app');
    const t = await ask(w.id, '이 화면', null, [h.service.stageAttachment(PNG)]);
    h.advance(6 * DAY);
    await ask(w.id, '이어서', t.threadId);
    h.advance(6 * DAY);
    expect(h.service.sweepAttachments()).toBe(0);
    h.advance(2 * DAY);
    expect(h.service.sweepAttachments()).toBe(1);
    expect(existsSync(dirOf(t.id))).toBe(false);
    expect([h.turn(t.id).attachments, h.turn(t.id).answerMd]).toEqual([null, '봤습니다']);
  });

  test('보관 기간이 0이면 지우지 않는다', async () => {
    h = workspaceHarness({ env: { WORKSPACE_ATTACHMENT_KEEP_DAYS: '0' } });
    const w = await h.register('app');
    await ask(w.id, '이 화면', null, [h.service.stageAttachment(PNG)]);
    h.advance(400 * DAY);
    expect(h.service.sweepAttachments()).toBe(0);
  });

  test('작업 공간을 등록 해제하면 이미지도 지운다', async () => {
    h = workspaceHarness();
    const w = await h.register('app');
    const t = await ask(w.id, '이 화면', null, [h.service.stageAttachment(PNG)]);
    await h.service.delete(w.id);
    expect(existsSync(dirOf(t.id))).toBe(false);
  });
});
