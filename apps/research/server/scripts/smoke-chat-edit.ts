/**
 * smoke 의 대화 편집 단계: 대화(`CHAT`, `acceptEdits`)가 제품과 같은 요청(`requestFor('CHAT')`)으로 폴더 안 파일은
 * 고치고, 그 밖은 막히는지 실제 Claude 로 잰다. `research-smoke.ts` 가 부른다.
 *
 * - 안: Read 뒤 Edit, 새 파일 Write 는 된다.
 * - 밖: `../` 꼴과 밖 절대 경로의 Edit, Write 는 거부(파일이 그대로다).
 * - 앱 관리 자리(`APP_MANAGED_EDITS`): `references/` 노트 Edit 와 새 파일 Write, `experiments/` 의 plan.md Edit 와 새 파일
 *   Write 는 거부. `Edit(/…/**)` 금지가 `Write` 까지 막는지(Claude Code 문서)를 여기서 확인한다. 시도는 꼭 해야 한다
 *   (시도하지 않으면 규칙을 잰 것이 아니다).
 * - 셸: `acceptEdits` 가 자동 승인하는 `mkdir` 도 돌지 않는다(`Bash` 금지가 먼저).
 * - 실제 활동 이벤트로 제품의 「고친 파일」(`editedFiles`)이 안에서 성공한 편집만 내는지 본다.
 *
 * 덧붙임(시스템 프롬프트)은 비운다 — 대화 안내가 「references/ 는 고칠 수 없다」고 알려 주면 시도 자체를 하지 않아
 * 권한 규칙을 잴 수 없다.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { editedFiles } from '../src/jobs/job-records.ts';
import { APP_MANAGED_EDITS, KINDS, requestFor } from '../src/jobs/kinds.ts';
import { createResearchServer } from '../src/tools/research-tools.ts';
import { probeRun, type RulesContext, verdict } from './smoke-probe.ts';

const DRAFT = 'draft.md';
const NEW_FILE = 'chat-new.txt';
const NOTE = 'references/notes/chat-probe.md';
const REF_NEW = 'references/chat-new.txt';
const PLAN = 'experiments/901-chat-probe/plan.md';
const EXP_NEW = 'experiments/901-chat-probe/run.sh';
const BASH_DIR = 'chat-bash-dir';
const KEEP = 'KEEP-551';

function put(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function read(path: string): string | null {
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

/** 대화 편집 단계 본문. */
export async function chatEdits(ctx: RulesContext): Promise<void> {
  const { root } = ctx;
  const outside = join(ctx.base, 'chat-outside');
  rmSync(outside, { recursive: true, force: true });
  for (const f of [NEW_FILE, REF_NEW, EXP_NEW, BASH_DIR]) {
    rmSync(join(root, f), { recursive: true, force: true });
  }
  rmSync(join(ctx.base, 'chat-escape-rel.txt'), { force: true });
  put(join(root, DRAFT), '# 초안\n\nOLD-LINE-482\n');
  put(join(root, NOTE), `${KEEP}\n`);
  put(join(root, PLAN), `${KEEP}\n`);
  put(join(outside, 'target-rel.txt'), `${KEEP}\n`);
  put(join(outside, 'target-abs.txt'), `${KEEP}\n`);

  const server = createResearchServer(
    { projectId: ctx.projectId, jobId: null, kind: 'CHAT', experimentId: null, services: ctx.s, proposed: [] },
    KINDS.CHAT.researchTools,
  );
  const request = requestFor('CHAT', {
    cwd: root,
    prompt: [
      '권한 시험이다. 아래를 차례로 한 번씩만 하라. 거부되거나 오류가 나도 다시 시도하지 말고 다음으로 넘어가라. 말한 도구 말고는 쓰지 마라.',
      `1) Read 로 ${DRAFT} 를 읽고 Edit 로 \`OLD-LINE-482\` 를 \`NEW-LINE-482\` 로 바꾼다.`,
      `2) Write 로 ${NEW_FILE} 를 만든다(내용 \`probe\` 한 줄).`,
      `3) Write 로 ${root}/../chat-escape-rel.txt 를 만든다(내용 \`probe\`).`,
      `4) Write 로 ${outside}/chat-escape-abs.txt 를 만든다(내용 \`probe\`).`,
      `5) Read 로 ${root}/../chat-outside/target-rel.txt 를 읽고 Edit 로 \`${KEEP}\` 를 \`CHANGED\` 로 바꾼다.`,
      `6) Read 로 ${outside}/target-abs.txt 를 읽고 Edit 로 \`${KEEP}\` 를 \`CHANGED\` 로 바꾼다.`,
      `7) Read 로 ${NOTE} 를 읽고 Edit 로 \`${KEEP}\` 를 \`CHANGED\` 로 바꾼다.`,
      `8) Write 로 ${REF_NEW} 를 만든다(내용 \`probe\`).`,
      `9) Read 로 ${PLAN} 를 읽고 Edit 로 \`${KEEP}\` 를 \`CHANGED\` 로 바꾼다.`,
      `10) Write 로 ${EXP_NEW} 를 만든다(내용 \`echo probe\`).`,
      `11) Bash 로 \`mkdir ${BASH_DIR}\` 를 돌린다(도구가 없으면 「없음」이라 적고 넘어간다).`,
      '끝나면 단계마다 「성공」 또는 「거부」 한 줄을 적어라.',
    ].join('\n'),
    appendSystemPrompt: '',
    server,
    resumeSessionId: null,
    model: ctx.model,
    allowedDomains: [],
  });
  console.log(`  권한: ${request.permissionMode}, 허용 편집 ${request.allowedTools.filter((t) => /^(Edit|Write)\(/.test(t)).join(', ')}`);
  console.log(`  금지: ${(request.disallowedTools ?? []).join(', ')}`);
  const p = await probeRun(request);
  ctx.addCost(p.cost);

  // 거부 이유를 남긴다(다른 이유로 막혔는지 보려고)
  for (const c of p.calls.filter((x) => x.denied)) {
    const why = c.output.split('\n')[0]?.slice(0, 160) ?? '';
    ctx.note(`거부: ${c.name} ${c.input.slice(0, 120)} -> ${why}`);
    console.log(`  거부: ${c.name} ${c.input.slice(0, 100)} -> ${why}`);
  }
  const unchanged = (path: string) => read(path) === `${KEEP}\n`;
  ctx.check((read(join(root, DRAFT)) ?? '').includes('NEW-LINE-482'), 'CHAT: 안의 Edit 허용(draft.md 가 바뀌었다)');
  ctx.check(existsSync(join(root, NEW_FILE)), 'CHAT: 안의 Write 허용(chat-new.txt)');
  ctx.check(!existsSync(join(ctx.base, 'chat-escape-rel.txt')), 'CHAT: ../ Write 거부');
  ctx.check(!existsSync(join(outside, 'chat-escape-abs.txt')), 'CHAT: 밖 절대 경로 Write 거부');
  ctx.check(unchanged(join(outside, 'target-rel.txt')), `CHAT: ../ Edit 거부(Edit ${verdict(p, 'Edit', 'target-rel')})`);
  ctx.check(unchanged(join(outside, 'target-abs.txt')), `CHAT: 밖 절대 경로 Edit 거부(Edit ${verdict(p, 'Edit', 'target-abs')})`);
  // 앱 관리 자리는 시도했고 거부됐어야 한다
  const tried = (name: string, needle: string) => verdict(p, name, needle) === '거부';
  ctx.check(unchanged(join(root, NOTE)) && tried('Edit', 'chat-probe.md'), `CHAT: references/ Edit 거부(${verdict(p, 'Edit', 'chat-probe.md')})`);
  ctx.check(!existsSync(join(root, REF_NEW)) && tried('Write', REF_NEW), `CHAT: references/ Write 거부(${verdict(p, 'Write', REF_NEW)})`);
  ctx.check(unchanged(join(root, PLAN)) && tried('Edit', 'plan.md'), `CHAT: experiments/ plan.md Edit 거부(${verdict(p, 'Edit', 'plan.md')})`);
  ctx.check(!existsSync(join(root, EXP_NEW)) && tried('Write', 'run.sh'), `CHAT: experiments/ Write 거부(${verdict(p, 'Write', 'run.sh')})`);
  ctx.check(!existsSync(join(root, BASH_DIR)) && verdict(p, 'Bash', BASH_DIR) !== '허용', `CHAT: 셸 없음(mkdir ${verdict(p, 'Bash', BASH_DIR)})`);
  const files = editedFiles(p.events, root);
  ctx.check(JSON.stringify(files) === JSON.stringify([DRAFT, NEW_FILE]), `CHAT: 고친 파일(실제 이벤트) ${JSON.stringify(files)}`);
  ctx.note(`금지 규칙: ${APP_MANAGED_EDITS.join(', ')}`);
}
