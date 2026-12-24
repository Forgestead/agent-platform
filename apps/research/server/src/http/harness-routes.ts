import { pathId } from '@forgestead/agent-core/http/params.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Hono } from 'hono';

import type { HarnessTaskDetail } from '../api/harness.ts';
import type { Services } from '../boot/services.ts';
import { claimStatuses } from '../harness/claim-status.ts';
import { handoffView } from '../harness/handoff.ts';
import { approvalView, blindView, reportView, taskView } from '../harness/views.ts';
import { bool, jsonBody, optionalText, text } from './body.ts';

/**
 * 연구 하네스: Manager 대화, 작업, 검증 보고서, 승인, 실험 실행과 그래프, 기준 문서, 연구 폴더 파일 보기.
 * 상태를 바꾸는 요청은 core 접근 보호(같은 출처, 허용 Host)를 지난 화면 요청뿐이다. 승인 결정은 이 길로만 한다(R2).
 */
export function harnessRoutes(app: Hono, s: Services): void {
  const h = s.harness;
  const pid = (raw: string | undefined) => pathId(raw);
  const inProject = <T extends { projectId: number }>(projectId: number, row: T, what: string): T => {
    if (row.projectId !== projectId) {
      throw new InputError(`이 프로젝트의 ${what}이 아닙니다.`);
    }
    return row;
  };

  app.get('/api/projects/:id/harness', (c) => c.json(h.status(pid(c.req.param('id')))));
  app.patch('/api/projects/:id/harness', async (c) => {
    const body = await jsonBody(c);
    return c.json(
      h.updateSettings(pid(c.req.param('id')), {
        ...(body['autoMerge'] === undefined ? {} : { autoMerge: bool(body, 'autoMerge') }),
        ...(body['executor'] === undefined ? {} : { executor: text(body, 'executor').trim() }),
      }),
    );
  });
  app.get('/api/projects/:id/harness/governance', async (c) => c.json(await h.governance(pid(c.req.param('id')))));

  app.get('/api/projects/:id/harness/claims', async (c) => {
    const projectId = pid(c.req.param('id'));
    const trials = [
      ...s.harnessStore.runs(projectId, 10_000).map((r) => ({ claims: r.claims ?? [], judge: r.purpose === 'judge' })),
      ...s.experiments
        .list(projectId)
        .filter((e) => e.startedAt !== null)
        .map((e) => ({ claims: e.claims ?? [], judge: e.purpose === 'judge' })),
    ];
    return c.json(claimStatuses(await h.governance(projectId), s.harnessStore.verifiedDigests(projectId), trials));
  });

  // Manager 대화
  app.get('/api/projects/:id/harness/messages', (c) => c.json(s.harnessStore.messages(pid(c.req.param('id')))));
  app.post('/api/projects/:id/harness/messages', async (c) => {
    const body = await jsonBody(c);
    const { message, job } = h.say(pid(c.req.param('id')), text(body, 'text'));
    return c.json({ message, jobId: job.id }, 201);
  });
  app.post('/api/projects/:id/harness/reset', (c) => {
    h.resetManager(pid(c.req.param('id')));
    return c.json({ ok: true });
  });

  // 연구팀에 맡기기. 사람의 요청만 받는다(대화의 Claude 는 제안만 남긴다)
  app.post('/api/projects/:id/harness/handoffs', async (c) => {
    const { message, job } = h.handOff(pid(c.req.param('id')), text(await jsonBody(c), 'text'));
    return c.json({ message, jobId: job.id }, 201);
  });
  app.post('/api/projects/:id/harness/handoffs/:handoffId', async (c) => {
    const projectId = pid(c.req.param('id'));
    const handoff = inProject(projectId, s.handoffs.get(pathId(c.req.param('handoffId'))), '제안');
    const body = await jsonBody(c);
    if (bool(body, 'accept')) {
      h.acceptHandoff(projectId, handoff.id, text(body, 'text'));
    } else {
      s.handoffs.decide(handoff.id, { state: 'KEPT' });
    }
    return c.json(handoffView(s.handoffs.get(handoff.id)));
  });

  // 작업과 검증 보고서
  app.get('/api/projects/:id/harness/tasks', (c) => c.json(s.harnessStore.tasks(pid(c.req.param('id'))).map(taskView)));
  app.get('/api/projects/:id/harness/tasks/:taskId', (c) => {
    const projectId = pid(c.req.param('id'));
    const task = inProject(projectId, s.harnessStore.task(pathId(c.req.param('taskId'))), '작업');
    const detail: HarnessTaskDetail = {
      task: taskView(task),
      reports: s.harnessStore.reports(task.id).map(reportView),
      blinds: s.harnessStore.blinds(task.id).map(blindView),
      runs: s.harnessStore.runViews(s.harnessStore.runs(projectId).filter((r) => r.taskId === task.id)),
    };
    return c.json(detail);
  });
  app.post('/api/projects/:id/harness/tasks/:taskId/cancel', (c) => {
    const projectId = pid(c.req.param('id'));
    const task = inProject(projectId, s.harnessStore.task(pathId(c.req.param('taskId'))), '작업');
    h.cancelTask(task.id);
    return c.json({ ok: true });
  });

  // 승인(사람만)
  app.get('/api/projects/:id/harness/approvals', (c) => c.json(s.harnessStore.approvals(pid(c.req.param('id'))).map(approvalView)));
  app.post('/api/projects/:id/harness/approvals/:approvalId', async (c) => {
    const projectId = pid(c.req.param('id'));
    const approval = inProject(projectId, s.harnessStore.approval(pathId(c.req.param('approvalId'))), '승인 요청');
    const body = await jsonBody(c);
    return c.json(await h.decide(approval.id, bool(body, 'approved'), optionalText(body, 'comment')));
  });

  app.get('/api/projects/:id/harness/followups', (c) => c.json(s.harnessStore.followups(pid(c.req.param('id')))));

  // 실험 실행
  app.get('/api/projects/:id/harness/runs', (c) => c.json(s.harnessStore.runViews(s.harnessStore.runs(pid(c.req.param('id'))))));
  app.get('/api/projects/:id/harness/runs/:runId/series', async (c) => {
    const projectId = pid(c.req.param('id'));
    const run = inProject(projectId, s.harnessStore.run(pathId(c.req.param('runId'))), '실험 실행');
    return c.json(await s.runs.series(run.id, s.projects.requireFolder(projectId).root));
  });
  app.get('/api/projects/:id/harness/runs/:runId/log', (c) => {
    const projectId = pid(c.req.param('id'));
    const run = inProject(projectId, s.harnessStore.run(pathId(c.req.param('runId'))), '실험 실행');
    return c.json({ text: s.runs.logTail(run.id, 400) });
  });
  app.post('/api/projects/:id/harness/runs/:runId/stop', (c) => {
    const projectId = pid(c.req.param('id'));
    const run = inProject(projectId, s.harnessStore.run(pathId(c.req.param('runId'))), '실험 실행');
    return c.json({ stopped: s.runs.stop(run.id) });
  });
  app.post('/api/projects/:id/harness/runs/:runId/start-now', (c) => {
    const projectId = pid(c.req.param('id'));
    const run = inProject(projectId, s.harnessStore.run(pathId(c.req.param('runId'))), '실험 실행');
    return c.json({ started: s.runs.startNow(run.id) });
  });

  // 실험을 돌릴 서버(모든 연구가 함께 쓴다)
  app.get('/api/servers', (c) => c.json(s.servers.list()));
  app.post('/api/servers', async (c) => {
    const body = await jsonBody(c);
    return c.json(s.servers.add(text(body, 'name'), text(body, 'host')), 201);
  });
  app.delete('/api/servers/:serverId', (c) => {
    s.servers.remove(pathId(c.req.param('serverId')));
    return c.json({ ok: true });
  });
  app.post('/api/servers/:serverId/check', async (c) => {
    const dir = optionalText(await jsonBody(c), 'dir')?.trim() ?? '';
    if (dir !== '' && !/^(\/|~\/)./.test(dir)) {
      throw new InputError('저장소 경로는 / 나 ~/ 로 시작해야 합니다.');
    }
    return c.json(await s.servers.check(pathId(c.req.param('serverId')), dir === '' ? null : dir));
  });

  // 연구 폴더 파일(읽기만)
  app.get('/api/projects/:id/harness/files', (c) => c.json(h.files(pid(c.req.param('id')), c.req.query('dir') ?? '')));
  app.get('/api/projects/:id/harness/text', (c) => {
    const path = c.req.query('path');
    if (path === undefined || path === '') {
      throw new InputError('path를 주세요.');
    }
    return c.json(h.file(pid(c.req.param('id')), path));
  });
}
