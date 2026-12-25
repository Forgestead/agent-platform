import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { AutoGate } from '@forgestead/agent-core/auto/pace.ts';
import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';

import type { Comparison, ManagerMessageView, TaskView } from '../../src/api/harness.ts';
import { type HttpRig, httpRig } from './http.ts';
import { FakeHost, initStudy, StudyGit } from './study.ts';

export type Turn = (request: ClaudeRunRequest, tools: FakeTools) => Promise<void> | void;

/** 역할마다 차례로 쓸 대답. 역할은 요청의 하네스 도구로 가린다. */
export function roles(turns: {
  manager?: Turn[];
  worker?: Turn[];
  blind?: Turn[];
  verifier?: Turn[];
  auditor?: Turn[];
  tracer?: Turn[];
  omissions?: Turn[];
  reviewer?: Turn[];
  venue?: Turn[];
  form?: Turn[];
  comments?: Turn[];
  answers?: Turn[];
}) {
  const used = {
    manager: 0,
    worker: 0,
    blind: 0,
    verifier: 0,
    auditor: 0,
    tracer: 0,
    omissions: 0,
    reviewer: 0,
    venue: 0,
    form: 0,
    comments: 0,
    answers: 0,
  };
  return async (request: ClaudeRunRequest, tools: FakeTools) => {
    const allowed = request.allowedTools ?? [];
    const role = allowed.includes('mcp__harness__assign_task')
      ? 'manager'
      : allowed.includes('mcp__harness__file_report')
        ? 'verifier'
        : allowed.includes('mcp__harness__record_blind')
          ? 'blind'
          : allowed.includes('mcp__harness__file_audit')
            ? 'auditor'
            : allowed.includes('mcp__harness__check_sentences')
              ? 'tracer'
              : allowed.includes('mcp__harness__file_omissions')
                ? 'omissions'
                : allowed.includes('mcp__harness__file_review')
                  ? 'reviewer'
                  : allowed.includes('mcp__harness__file_venue')
                    ? 'venue'
                    : allowed.includes('mcp__harness__file_form')
                      ? 'form'
                      : allowed.includes('mcp__harness__file_comments')
                        ? 'comments'
                        : allowed.includes('mcp__harness__file_answers')
                          ? 'answers'
                          : 'worker';
    const list = turns[role] ?? [];
    const turn = list[used[role]++];
    await turn?.(request, tools);
    return { text: `${role} 차례 ${used[role]}` };
  };
}

export const assign: Turn = async (_r, tools) => {
  await tools.call('mcp__harness__assign_task', {
    role: 'writer',
    title: 'Notes update',
    goal: '노트에 H2 근거를 적는다',
    claims: ['H2'],
    acceptance: '노트에 한 줄이 늘었다',
    reason: '근거가 비어 있다',
    next: ['판정 기준 정하기'],
  });
};
export const submit: Turn = async (_r, tools) => {
  await tools.call('mcp__harness__submit_work', {
    summary: '노트를 고쳤습니다',
    claims: ['H2'],
    evidence: [],
    files: ['docs/notes.md'],
    notes: '',
    followups: ['다음에 볼 것'],
    awaitRuns: [],
    responses: [],
  });
};
export const editNotes =
  (line: string): Turn =>
  async (request, tools) => {
    writeFileSync(join(request.cwd, 'docs/notes.md'), `# 노트\n${line}\n`);
    await submit(request, tools);
  };
export const report =
  (verdict: 'pass' | 'fail', compared: Comparison[] = []): Turn =>
  async (_r, tools) => {
    await tools.call('mcp__harness__file_report', {
      verdict,
      summary: verdict === 'pass' ? '문제 없음' : '근거가 없습니다',
      issues:
        verdict === 'pass'
          ? []
          : [
              {
                id: 'V1',
                file: 'docs/notes.md',
                location: '2행',
                type: '근거 없음',
                observed: '근거 행렬 항목이 없다',
                rule: 'R6',
                reason: '실측 수치는 근거가 필요하다',
                owner: 'writer',
                request: '근거를 적는다',
              },
            ],
      rechecks: [],
      compared,
    });
  };

/** 기준 문서가 있는 연구 하나를 등록한 서버. 닫는 것은 부르는 쪽이 한다. */
export async function setup(
  options: {
    readonly hook?: string;
    readonly autoMerge?: boolean;
    readonly files?: Record<string, string>;
    readonly now?: () => number;
    readonly pace?: AutoGate;
  } = {},
) {
  const host = new FakeHost();
  const rig = httpRig({
    harness: {
      git: new StudyGit(),
      gitHost: host,
      ciPollMs: 5,
      ciTimeoutMs: 2000,
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.pace === undefined ? {} : { pace: options.pace }),
    },
  });
  const dir = rig.folder();
  const origin = join(dir, '..', 'origin.git');
  host.origin = origin;
  await initStudy(dir, origin, {
    ...(options.hook === undefined ? {} : { hook: options.hook }),
    ...(options.files === undefined ? {} : { files: options.files }),
  });
  const res = await rig.call('POST', '/api/projects', { path: dir, name: '시험 연구', overview: false });
  const { project } = (await res.json()) as { project: { id: number } };
  await rig.idle();
  if (options.autoMerge === false) {
    await rig.json('PATCH', `/api/projects/${project.id}/harness`, { autoMerge: false }, 200);
  }
  return { r: rig, id: project.id, dir, origin, host };
}

export async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, what: string): Promise<T> {
  for (let i = 0; i < 1500; i++) {
    const v = await read();
    if (ok(v)) {
      return v;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`기다림이 끝나지 않았습니다: ${what}`);
}

export const tasksOf = (r: HttpRig, id: number) => r.json<TaskView[]>('GET', `/api/projects/${id}/harness/tasks`);

/** 병합까지 기다린다. 병합 뒤의 정리와 Manager 알림(뒤에서 돈다)까지 끝나야 다음 시험이 DB 를 닫을 수 있다. */
export async function merged(r: HttpRig, id: number): Promise<TaskView | undefined> {
  await until(
    () => r.json<ManagerMessageView[]>('GET', `/api/projects/${id}/harness/messages`),
    (m) => m.some((x) => x.author === 'system' && x.text.includes('병합됐습니다')),
    '병합 알림',
  );
  await r.idle();
  return (await tasksOf(r, id))[0];
}
