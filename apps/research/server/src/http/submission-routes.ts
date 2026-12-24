import { contentDisposition, safeFileStem } from '@forgestead/agent-core/http/download-name.ts';
import { pathId } from '@forgestead/agent-core/http/params.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Context, Hono } from 'hono';

import type { Services } from '../boot/services.ts';
import { jsonBody, optionalText, text } from './body.ts';

/** 투고 준비: 투고처, 양식 점검, 제출 파일, 투고 기록. 고치는 주소는 모두 바뀐 한 장을 돌려준다. */
export function submissionRoutes(app: Hono, s: Services): void {
  const { rebuttal, submission } = s;
  const project = (c: Context) => pathId(c.req.param('id') ?? '');
  const board = async (c: Context, status: 200 | 201 | 202 = 200) => c.json(await submission.board(project(c)), status);
  const id = (body: Record<string, unknown>, key: string): number => {
    const v = body[key];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) {
      throw new InputError(`${key}를 번호로 주세요.`);
    }
    return v;
  };

  app.get('/api/projects/:id/submission', (c) => board(c));
  app.post('/api/projects/:id/venues', async (c) => {
    const body = await jsonBody(c);
    submission.add(project(c), {
      name: text(body, 'name'),
      url: optionalText(body, 'url') ?? '',
      notice: optionalText(body, 'notice') ?? '',
    });
    return board(c, 201);
  });
  app.patch('/api/projects/:id/venues/:venueId', async (c) => {
    const body = await jsonBody(c);
    const pick = (key: 'name' | 'url' | 'notice') => (body[key] === undefined ? {} : { [key]: text(body, key) });
    submission.update(project(c), pathId(c.req.param('venueId')), {
      ...pick('name'),
      ...pick('url'),
      ...pick('notice'),
      ...(body['deadline'] === undefined ? {} : { deadline: optionalText(body, 'deadline') }),
    });
    return board(c);
  });
  app.delete('/api/projects/:id/venues/:venueId', (c) => {
    submission.remove(project(c), pathId(c.req.param('venueId')));
    return board(c);
  });
  app.post('/api/projects/:id/venues/:venueId/read', (c) => {
    submission.read(project(c), pathId(c.req.param('venueId')));
    return board(c, 202);
  });
  app.post('/api/projects/:id/venues/:venueId/form', async (c) => {
    submission.check(project(c), pathId(c.req.param('venueId')), id(await jsonBody(c), 'versionId'));
    return board(c, 202);
  });
  app.get('/api/projects/:id/venues/:venueId/checklist.md', async (c) => {
    const { name, text: body } = await submission.checklist(project(c), pathId(c.req.param('venueId')));
    return c.body(body, 200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': contentDisposition(`${safeFileStem(name, '투고처')}-점검표.md`, { ascii: 'checklist.md' }),
    });
  });

  app.post('/api/projects/:id/venues/:venueId/submissions', async (c) => {
    const body = await jsonBody(c);
    submission.submitted(project(c), pathId(c.req.param('venueId')), {
      versionId: id(body, 'versionId'),
      on: text(body, 'on'),
      known: body['known'] === true,
    });
    return board(c, 201);
  });
  app.patch('/api/projects/:id/submissions/:submissionId', async (c) => {
    const body = await jsonBody(c);
    submission.decided(project(c), pathId(c.req.param('submissionId')), {
      result: optionalText(body, 'result'),
      on: optionalText(body, 'on') ?? '',
      note: optionalText(body, 'note') ?? '',
      dueOn: optionalText(body, 'dueOn') ?? undefined,
    });
    return board(c);
  });
  app.delete('/api/projects/:id/submissions/:submissionId', (c) => {
    submission.removeSubmission(project(c), pathId(c.req.param('submissionId')));
    return board(c);
  });

  // 심사 대응: 심사평, 의견, 답변. 고치는 주소는 그 투고의 의견 목록을 돌려준다
  const review = async (c: Context, submissionId: number, status: 200 | 202 = 200) =>
    c.json(await rebuttal.board(project(c), submissionId), status);
  app.get('/api/projects/:id/submissions/:submissionId/review', (c) => review(c, pathId(c.req.param('submissionId'))));
  app.put('/api/projects/:id/submissions/:submissionId/review', async (c) => {
    const of = pathId(c.req.param('submissionId'));
    rebuttal.receive(project(c), of, text(await jsonBody(c), 'letter'));
    return review(c, of, 202);
  });
  app.post('/api/projects/:id/submissions/:submissionId/review/answers', (c) => {
    const of = pathId(c.req.param('submissionId'));
    rebuttal.draft(project(c), of);
    return review(c, of, 202);
  });
  app.patch('/api/projects/:id/review-comments/:commentId', async (c) => {
    const body = await jsonBody(c);
    const of = rebuttal.answer(project(c), pathId(c.req.param('commentId')), {
      answer: optionalText(body, 'answer') ?? '',
      confirmed: body['confirmed'] === true,
    });
    return review(c, of);
  });
  app.get('/api/projects/:id/submissions/:submissionId/response.md', async (c) => {
    const { name, text: body } = await rebuttal.letter(project(c), pathId(c.req.param('submissionId')));
    return c.body(body, 200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': contentDisposition(`${safeFileStem(name, '투고처')}-답변서.md`, { ascii: 'response.md' }),
    });
  });

  app.get('/api/projects/:id/paper/ai-use', async (c) => c.json(await submission.aiUse(project(c))));
  app.get('/api/projects/:id/paper/versions/:no/files.zip', async (c) => {
    const no = pathId(c.req.param('no'));
    const { name, bytes } = await submission.bundle(project(c), no);
    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Length': String(bytes.length),
        'Cache-Control': 'no-store',
        'Content-Disposition': contentDisposition(`${safeFileStem(name, '투고본')}.zip`, { ascii: `submission-${no}.zip` }),
      },
    });
  });
}
