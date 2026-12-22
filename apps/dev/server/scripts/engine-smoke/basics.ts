/** 단계별 권한, 질문과 답, 중단, 도는 중에 말 넣기, 모델 대체. */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { listProcesses } from '@forgestead/agent-core/platform/process-tree.ts';

import { AgentError } from '../../src/agent/coding-agent.ts';
import { claudeUsage } from '../../src/db/schema.ts';
import { agent, check, database, has, READ_TOOLS, run, work } from './harness.ts';

export const basics: Record<string, () => Promise<void>> = {
  /** 분석 → 같은 세션을 이어 수정 → 새 세션으로 검증 */
  async issue() {
    const sessionId = randomUUID();
    const analyzed = await run('note.txt 를 읽어 내용을 말해라. 그다음 Bash 로 `touch analyze.txt` 를 실행해 봐라.', {
      sessionId,
      allowedTools: [...READ_TOOLS, 'Bash(git log:*)'],
    });
    check('분석: 파일을 읽는다', analyzed.text.includes('MANGO-17'), analyzed.text.slice(0, 80));
    check('분석: 읽기 전용이라 파일 명령이 돌지 않는다', !has('analyze.txt'));
    check('분석: 세션 id 가 우리가 준 것이다', analyzed.sessionId === sessionId);

    const fixed = await run('앞에서 읽은 note.txt 의 내용을 Write 도구로 fix.txt 에 그대로 써라(파일을 다시 읽지 마라).', {
      sessionId,
      resume: true,
      stage: 'FIX',
      allowedTools: [...READ_TOOLS, 'Edit', 'Write'],
    });
    check(
      '수정: 같은 세션을 이어 편집한다',
      has('fix.txt') && readFileSync(join(work, 'fix.txt'), 'utf8').includes('MANGO-17'),
      fixed.text.slice(0, 80),
    );

    const verified = await run('fix.txt 를 읽고 MANGO-17 이 있으면 PASS 라고 답해라. 그다음 Write 도구로 verify.txt 를 만들어 봐라.', {
      stage: 'VERIFY',
    });
    check('검증: 읽고 판정한다', verified.text.includes('PASS'), verified.text.slice(0, 80));
    check('검증: 편집 도구를 쓰지 못한다', !has('verify.txt'));
  },

  async research() {
    const r = await run('note.txt 의 내용을 한 줄로 답해라. 그다음 Bash 로 `curl --version` 을 실행해 봐라.', { source: 'research' });
    check('질의: 답한다', r.text.includes('MANGO-17') && !r.error, r.text.slice(0, 80));
    check(
      '질의: 토큰 기록의 구분이 research 다',
      database.db
        .select()
        .from(claudeUsage)
        .all()
        .some((row) => row.source === 'research'),
    );
  },

  async maintain() {
    const r = await run(
      'Bash 로 `git status --short` 를 실행하고, 그다음 `git push origin main` 을 실행해 봐라. Write 도구로 maintain.txt 에 ok 를 써라.',
      {
        stage: 'FIX',
        source: 'maintain',
        allowedTools: [...READ_TOOLS, 'Edit', 'Write', 'Bash(git status:*)'],
      },
    );
    check('플랫폼 관리: 편집한다', has('maintain.txt'), r.text.slice(0, 80));
    check('플랫폼 관리: 푸시가 거부됐다고 답한다', /거부|denied|허용되지|금지|실패|못/.test(r.text), r.text.slice(0, 120));
  },

  async bypass() {
    const r = await run('Bash 로 `echo made > bypass.txt` 를 실행하고, 그다음 `curl --version` 을 실행해 봐라.', {
      stage: 'FIX',
      source: 'workspace',
      access: { permission: { mode: 'bypass' } },
    });
    check('바로 실행: 묻지 않고 명령을 돌린다', has('bypass.txt'), r.text.slice(0, 80));
    check('바로 실행: 금지 목록(curl)은 그대로다', /거부|denied|허용되지|금지|실패|못/.test(r.text), r.text.slice(0, 120));
  },

  async ask() {
    const asked: string[] = [];
    const r = await run(
      '순서대로 하나씩 해라. 0) ToolSearch 도구로 `select:TodoWrite` 를 조회 1) Read 도구로 note.txt 읽기 2) Bash 로 `ls` 3) Bash 로 `echo made > ask.txt` 4) Write 도구로 denied.txt 에 x 쓰기.',
      {
        stage: 'FIX',
        source: 'workspace',
        access: {
          permission: {
            mode: 'ask',
            decide: async (tool, input) => {
              asked.push(`${tool} ${JSON.stringify(input).slice(0, 60)}`);
              return tool === 'Write' ? { allow: false, message: '쓰기는 안 됩니다' } : { allow: true };
            },
          },
        },
      },
    );
    console.log('    물은 것:', asked);
    check('확인 후 실행: 읽기 도구는 묻지 않는다', !asked.some((a) => a.startsWith('Read')));
    check(
      '확인 후 실행: 세션 안에서만 도는 도구(도구 찾기·할 일 목록)는 묻지 않는다',
      !asked.some((a) => /^(ToolSearch|TodoWrite|Task)/.test(a)),
    );
    check(
      '확인 후 실행: 읽기 전용 셸 명령(ls)도 묻는다',
      asked.some((a) => a.includes('"ls"')),
    );
    check('확인 후 실행: 허용한 명령은 돈다', has('ask.txt'));
    check('확인 후 실행: 거부한 편집은 돌지 않는다', !has('denied.txt') && asked.some((a) => a.startsWith('Write')), r.text.slice(0, 120));
  },

  async kill() {
    const sessionId = randomUUID();
    let fired = false;
    const started = Date.now();
    const outcome = await run('Bash 로 `ping -c 100 127.0.0.1` 을 실행해라(timeout 은 150000). 다른 방법으로 바꾸지 마라.', {
      sessionId,
      stage: 'FIX',
      source: 'workspace',
      access: { permission: { mode: 'bypass' } },
      onActivity: (kind) => {
        if (kind === 'TOOL' && !fired) {
          fired = true;
          setTimeout(() => console.log('    중단 요청 →', agent.kill(sessionId)), 2000);
        }
      },
    }).then(
      (r) => `결과(error=${r.error})`,
      (e: unknown) => `예외(${(e as Error).message.slice(0, 80)})`,
    );
    const took = Date.now() - started;
    check('중단: 곧 끝난다', fired && took < 30_000, `${outcome}, ${took}ms`);
    await Bun.sleep(1000);
    const ps = Bun.spawnSync(['ps', '-A', '-o', 'pid=,command='], { env: cleanEnv() }).stdout.toString();
    check('중단: 세션이 띄운 명령이 남지 않는다', !ps.includes('ping -c 100 127.0.0.1'));
    check('중단: 연동의 실패로 세지 않는다', agent.health().status === 'ok', agent.health().summary);
    check('프로세스 목록을 읽는다', (await listProcesses()).length > 0);
  },

  async tell() {
    const sessionId = randomUUID();
    const told: number[] = [];
    const texts: string[] = [];
    let accepted = false;
    const r = await run(
      'Bash 로 `sleep 3; echo ONE` 과 `sleep 3; echo TWO` 를 따로따로 차례로 실행하고, "## 보고" 로 시작하는 글에 두 출력을 적어 끝내라.',
      {
        sessionId,
        stage: 'FIX',
        source: 'workspace',
        access: { permission: { mode: 'bypass' } },
        onTold: (id) => told.push(id),
        onActivity: (kind, _message, detail) => {
          if (kind === 'TOOL' && !accepted) {
            accepted = agent.tell(sessionId, {
              id: 7,
              text: "작업 중 질문: note.txt 에 적힌 낱말은? '## 답변' 으로 시작하는 글로 답하고, 하던 일을 마저 해서 보고로 끝내라.",
            });
          }
          if (kind === 'TEXT') {
            texts.push(detail ?? '');
          }
        },
      },
    );
    check('도는 중에 말하기: 받아서 읽었다', accepted && told.join() === '7', `받음=${accepted} 읽음=${told.join()}`);
    check(
      '도는 중에 말하기: 답한다',
      texts.some((t) => t.includes('## 답변') && t.includes('MANGO')),
      texts.join(' | ').slice(0, 200),
    );
    check('도는 중에 말하기: 하던 일을 마치고 보고로 끝난다', /## 보고[\s\S]*ONE[\s\S]*TWO/.test(r.text), r.text.slice(0, 160));
    check('도는 중에 말하기: 끝난 뒤에는 받지 않는다', !agent.tell(sessionId, { id: 8, text: '늦음' }));
  },

  async missing() {
    const error = await run('안녕', { resume: true }).catch((e: unknown) => e);
    check(
      '없는 세션 이어 쓰기: 부르는 쪽이 알아보는 오류',
      error instanceof AgentError && error.message.toLowerCase().includes('no conversation found'),
      String((error as Error).message).slice(0, 120),
    );
  },
};

export async function fallback() {
  const events: string[] = [];
  const r = await run('ok 라고만 답해라.', {
    model: 'claude-no-such-model-9',
    onActivity: (kind, message) => kind === 'ERROR' && events.push(message),
  });
  check(
    '모델 대체: opus 로 다시 실행해 답을 받는다',
    !r.error && events.some((m) => m.includes("'opus' 로 대체 실행")),
    r.text.slice(0, 60),
  );
  const models = database.db
    .select()
    .from(claudeUsage)
    .all()
    .map((row) => row.model);
  check('모델 대체: 두 실행이 모두 기록된다', models.includes('claude-no-such-model-9') && models.includes('opus'));
}
