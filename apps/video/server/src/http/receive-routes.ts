import { fromPage } from '@forgestead/agent-core/http/access-control.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import {
  parseTransfer,
  RECEIVE_PATH,
  type Received,
  type ReceiveOptions,
  type Transfer,
  TRANSFER_FILES_MAX,
} from '@forgestead/contract/transfer.ts';
import type { Hono } from 'hono';

import { screenPath } from '../api/screens.ts';
import type { Services } from '../boot/services.ts';
import { checkBriefText, checkMaterial } from '../upload/check.ts';

interface SentFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/** 다른 플랫폼이 보낸 내용(약속 `transfer.ts`)으로 프로젝트를 만든다. 글은 설명, 그림은 자료가 된다. */
export function receiveRoutes(s: Services): (app: Hono) => void {
  return (app) => {
    app.get(RECEIVE_PATH, (c) => c.json({ places: null, blocked: null } satisfies ReceiveOptions));
    app.post(RECEIVE_PATH, async (c) => {
      if (!fromPage(c.req.raw)) {
        return c.json({ ok: false, result: '이 화면에서만 요청할 수 있습니다.' } satisfies Received, 403);
      }
      const form = await c.req.formData().catch(() => null);
      const data = form?.get('data');
      const sent = typeof data === 'string' ? parseTransfer(data) : '보낸 내용을 읽지 못했습니다.';
      if (typeof sent === 'string' || sent.kind !== 'video') {
        return c.json({ ok: false, result: typeof sent === 'string' ? sent : '받을 수 없는 내용입니다.' } satisfies Received);
      }
      const files: SentFile[] = [];
      for (const v of (form?.getAll('file') ?? []) as unknown[]) {
        if (v instanceof File) {
          files.push({ name: v.name, bytes: new Uint8Array(await v.arrayBuffer()) });
        }
      }
      try {
        return c.json(receive(s, sent, files));
      } catch (e) {
        if (e instanceof InputError) {
          return c.json({ ok: false, result: e.message } satisfies Received);
        }
        throw e;
      }
    });
  };
}

function receive(s: Services, sent: Transfer, files: readonly SentFile[]): Received {
  if (files.length > TRANSFER_FILES_MAX) {
    throw new InputError(`그림은 ${TRANSFER_FILES_MAX}개까지 보낼 수 있습니다.`);
  }
  // 받지 못할 것이 있으면 프로젝트를 만들기 전에 알린다
  const text = checkBriefText(`${sent.body}\n\n보낸 곳: ${sent.from}\n`);
  for (const f of files) {
    checkMaterial(f.name, f.bytes);
  }
  const { id } = s.projects.create(sent.title);
  s.projects.setLectureSettings(id, { approveTopics: true });
  s.assets.writeBrief(id, '보낸 내용.md', text);
  for (const f of files) {
    s.assets.addMaterial(id, f.name, f.bytes);
  }
  return { ok: true, result: '영상 프로젝트를 만들었습니다.', href: screenPath({ screen: 'playlist', projectId: id }) };
}
