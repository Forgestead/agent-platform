import { contentDisposition } from '@forgestead/agent-core/http/download-name.ts';
import { ParamError, pathId } from '@forgestead/agent-core/http/params.ts';
import type { Hono } from 'hono';
import { z } from 'zod';

import { CHARS_PER_SECOND } from '../api/reading.ts';
import { type ScriptData, type StageName, STAGES } from '../api/stage-data.ts';
import type { Services } from '../boot/services.ts';
import { NotFoundError } from '../errors.ts';
import { jobView } from '../jobs/views.ts';
import { exportFile, exportFormat } from '../stage/export.ts';
import { questionView, stageView } from '../stage/stage-view.ts';
import { FINDINGS } from '../tools/check-tools.ts';
import { jsonBody } from './respond.ts';

const FEEDBACK = z.object({
  text: z.string().default(''),
  comments: z
    .array(z.object({ item: z.string(), text: z.string() }))
    .max(200)
    .default([]),
});
const FIX = FEEDBACK.extend(FINDINGS.shape);
const ANSWER = z.object({ answer: z.string() });
const SCRIPT_EDIT = z.object({
  sections: z
    .array(z.object({ id: z.string(), narration: z.string(), onScreenText: z.string(), seconds: z.number() }))
    .min(1)
    .max(30),
});
const TEXT = z.object({ text: z.string() });
const COMMENT = z.object({ comment: z.string() });

/** 자료 하나와 단계(기획·대본·장면) 검토 라우트. 단계는 주소에서 소문자(`plan`·`script`·`scenes`)로 받는다. */
export function stageRoutes(s: Services): (app: Hono) => void {
  return (app) => {
    // 자료·설명 하나
    app.get('/api/assets/:id', (c) => {
      const row = s.assets.get(pathId(c.req.param('id')));
      return c.json(row.kind === 'BRIEF' ? s.assets.brief(row.id) : s.assets.view(row));
    });
    app.put('/api/assets/:id/text', async (c) => {
      const { text } = await jsonBody(c.req.raw, TEXT);
      const row = s.assets.updateBrief(pathId(c.req.param('id')), text);
      return c.json(s.assets.brief(row.id));
    });
    // 자료·설명의 코멘트(빈 글이면 지운다). 다시 분석하지 않는다
    app.put('/api/assets/:id/comment', async (c) => {
      const { comment } = await jsonBody(c.req.raw, COMMENT);
      const row = s.assets.setComment(pathId(c.req.param('id')), comment);
      return c.json(row.kind === 'BRIEF' ? s.assets.brief(row.id) : s.assets.view(row));
    });
    app.post('/api/assets/:id/retry', (c) => c.json(s.assets.view(s.assets.retry(pathId(c.req.param('id'))))));
    app.delete('/api/assets/:id', (c) => {
      s.assets.remove(pathId(c.req.param('id')));
      return c.json({ ok: true });
    });

    // 단계 화면
    app.get('/api/projects/:id/stages/:stage', (c) => {
      const id = pathId(c.req.param('id'));
      s.projects.get(id);
      return c.json(stageView(s.stages, s.jobs, s.checks, id, stageParam(c.req.param('stage'))));
    });

    // 시작(현재 판이 없거나 STALE)
    app.post('/api/projects/:id/stages/:stage/run', (c) => {
      const job = s.stages.run(pathId(c.req.param('id')), stageParam(c.req.param('stage')));
      return c.json(jobView(job), 202);
    });

    // 승인: 다음 단계 작업을 접수한다
    app.post('/api/projects/:id/stages/:stage/versions/:vid/approve', (c) => {
      const { version, next } = s.stages.approve(
        pathId(c.req.param('id')),
        stageParam(c.req.param('stage')),
        pathId(c.req.param('vid'), 'vid'),
      );
      return c.json({ versionId: version.id, next: next === null ? null : jobView(next) });
    });

    // 피드백(전체 글 + 항목 코멘트): 다시 하기를 접수한다
    app.post('/api/projects/:id/stages/:stage/versions/:vid/feedback', async (c) => {
      const body = await jsonBody(c.req.raw, FEEDBACK);
      const job = s.stages.feedback(pathId(c.req.param('id')), stageParam(c.req.param('stage')), pathId(c.req.param('vid'), 'vid'), body);
      return c.json(jobView(job), 202);
    });

    // 직접 고치기(대본만): 내레이션, 화면 글, 초를 고친 새 판을 만든다
    app.post('/api/projects/:id/stages/:stage/versions/:vid/edit', async (c) => {
      const id = pathId(c.req.param('id'));
      if (stageParam(c.req.param('stage')) !== 'SCRIPT') {
        throw new ParamError('직접 수정는 대본에서만 합니다.');
      }
      const { sections } = await jsonBody(c.req.raw, SCRIPT_EDIT);
      const rate = s.projects.get(id).speechRate ?? CHARS_PER_SECOND;
      const row = s.stages.editScript(id, pathId(c.req.param('vid'), 'vid'), sections, rate);
      return c.json({ versionId: row.id, version: row.version }, 201);
    });

    // 내용 검증(대본만): 다른 에이전트가 노트, 자료와 대조한다
    app.post('/api/projects/:id/stages/script/versions/:vid/check', (c) =>
      c.json(jobView(s.stages.checkScript(pathId(c.req.param('id')), pathId(c.req.param('vid'), 'vid'))), 202),
    );

    // 고른 지적을 사람이 쓴 피드백과 함께 보낸다
    app.post('/api/projects/:id/stages/script/versions/:vid/fix', async (c) => {
      const { findings, ...feedback } = await jsonBody(c.req.raw, FIX);
      return c.json(jobView(s.stages.fixScript(pathId(c.req.param('id')), pathId(c.req.param('vid'), 'vid'), findings, feedback)), 202);
    });

    // 내보내기(첨부): 장면표 CSV, 낭독 글 txt, 단계 문서 md. 기록에서 그때 만든다
    app.get('/api/projects/:id/stages/:stage/versions/:vid/export', (c) => {
      const id = pathId(c.req.param('id'));
      const stage = stageParam(c.req.param('stage'));
      const vid = pathId(c.req.param('vid'), 'vid');
      const format = exportFormat(c.req.query('format'));
      const project = s.projects.get(id);
      const row = s.stages.version(vid);
      if (row.projectId !== id || row.stage !== stage) {
        throw new NotFoundError(`판을 찾을 수 없습니다(#${vid}).`);
      }
      const file = exportFile(format, {
        projectName: project.name,
        stage,
        version: row.version,
        data: row.data,
        assets: new Map(s.assets.list(id, 'MATERIAL').map((a) => [a.id, a.file])),
        // 장면의 구성 이름: 승인된 대본, 없으면 지금 대본
        script: ((s.stages.approved(id, 'SCRIPT') ?? s.stages.current(id, 'SCRIPT'))?.data as ScriptData | undefined) ?? null,
      });
      return c.body(file.body, 200, {
        'Content-Type': file.contentType,
        'Content-Disposition': contentDisposition(file.name, { ascii: file.asciiName }),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
    });

    // 「확인할 것」 답
    app.post('/api/projects/:id/questions/:qid/answer', async (c) => {
      const { answer } = await jsonBody(c.req.raw, ANSWER);
      return c.json(questionView(s.stages.answer(pathId(c.req.param('id')), pathId(c.req.param('qid'), 'qid'), answer)));
    });
  };
}

function stageParam(value: string | undefined): StageName {
  const upper = (value ?? '').toUpperCase();
  if (!(STAGES as readonly string[]).includes(upper)) {
    throw new ParamError(`단계가 아닙니다: ${value ?? ''} (plan·script·scenes)`);
  }
  return upper as StageName;
}
