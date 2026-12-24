import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import { type FakeReply, fakeRunner, type FakeTools } from '@forgestead/agent-core/testing/fake-claude.ts';

import { JobService } from '../../src/jobs/job-service.ts';
import type { Fixture } from './fixture.ts';
import { services, type TestServices } from './services.ts';

export type Respond = (request: ClaudeRunRequest, tools: FakeTools) => FakeReply | void | Promise<FakeReply | void>;

export interface JobRig {
  readonly s: TestServices;
  readonly jobs: JobService;
  readonly requests: ClaudeRunRequest[];
  /** 다음 실행들의 대답(차례로 쓰고, 다 쓰면 마지막 것을 되풀이). */
  respond(...replies: Respond[]): void;
  /** 줄이 빌 때까지 기다린다. */
  idle(): Promise<void>;
}

/** 가짜 실행기(core fakeRunner)를 끼운 작업 서비스. 줄은 돌려 둔다. */
export function jobRig(
  f: Fixture,
  options: {
    readonly windows?: boolean;
    readonly sandboxMissing?: readonly string[];
    readonly effort?: string;
    readonly shellDenyPaths?: readonly string[];
    /** 실험이 끝나면 저절로 도는 검증도 대본으로 돌린다. 끄면 대본과 `requests` 에서 빼고 빈 답으로 끝낸다. */
    readonly checks?: boolean;
    /** 대화 세션의 갈래 만들기(기본: 받은 id 뒤에 `-fork` 를 붙인 id). */
    readonly forkSession?: (sessionId: string) => Promise<string>;
  } = {},
): JobRig {
  const s = services(f, options);
  let replies: Respond[] = [];
  let used = 0;
  const runner = fakeRunner(async (request, tools) => {
    const reply = replies[Math.min(used, replies.length - 1)];
    used++;
    return reply === undefined ? undefined : reply(request, tools);
  });
  const jobs = new JobService(f.database.db, s, {
    run: (request) =>
      options.checks !== true && request.allowedTools.includes('mcp__research__save_experiment_check')
        ? fakeRunner(() => undefined).run(request)
        : runner.run(request),
    model: 'haiku',
    effort: options.effort ?? null,
    gitIdentity: () => ({ name: 'Rig "Tester"', email: 'rig@example.invalid' }),
    ...(options.shellDenyPaths === undefined ? {} : { shellDenyPaths: options.shellDenyPaths }),
    forkSession: options.forkSession ?? ((id) => Promise.resolve(`${id}-fork`)),
  });
  jobs.start();
  return {
    s,
    jobs,
    requests: runner.requests,
    respond(...next) {
      replies = next;
      used = 0;
    },
    idle: () => jobs.queue.idle(),
  };
}
