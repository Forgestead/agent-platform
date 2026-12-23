/**
 * 실제 Claude 로 자료 분석과 기획 1판을 돌려 본다(토큰을 쓴다 — CI 에서는 돌리지 않는다).
 * 사용: bun run video:smoke [--serve]   (--serve: 끝난 뒤 서버를 띄워 둔다 — 결과를 화면으로 본다. Ctrl+C 로 끝)
 *
 * 진짜인 것: 기동 조립(`createServices`)·작업 줄·맞춤 도구·Claude Code(기본 haiku, `VIDEO_AGENT_SMOKE_MODEL` 로 바꾼다).
 * 스크립트가 만든 작은 PDF·PPTX·설명 md 를 임시 홈에 올리고, 끝나면 임시 홈을 지운다.
 * 프로젝트에는 분류(발표)와 목표 길이(1분), 자료와 설명에는 코멘트를 붙인다.
 * 확인: 자료마다 `save_material_notes` 호출과 분석 끝, 기획 작업의 `save_plan` 호출과 기획 1판,
 *       분류 지침·목표 길이·코멘트가 요청에 실림, 기획의 길이가 목표의 허용 폭 안, 판에 만들 때의 설정이 찍힘,
 *       모든 요청에 파일 쓰기·셸 도구가 허용되지 않음(허용 목록에 없고 금지 목록에 있음), 권한 모드 dontAsk,
 *       기획 요청과 같은 허용 목록으로 프로젝트 폴더 안은 읽히고 밖(임시 홈의 다른 파일)은 Read·Glob·Grep 모두 거부됨.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import { runClaude } from '@forgestead/agent-core/claude/runner.ts';
import { readEnvFile } from '@forgestead/agent-core/config/env.ts';
import { listen } from '@forgestead/agent-core/http/listen.ts';

import { targetRange, withinTarget } from '../src/api/limits.ts';
import { CATEGORY_LABELS, type PlanData, type ProjectSettings } from '../src/api/stage-data.ts';
import { ENV_FILE } from '../src/boot/env-template.ts';
import { createServices } from '../src/boot/services.ts';
import { loadConfig } from '../src/config/config.ts';
import { openVideoDatabase } from '../src/db/open.ts';
import { createHandler } from '../src/http/app.ts';
import { WRITE_TOOLS } from '../src/jobs/kinds.ts';
import { buildPptx, tinyPdf, utf8 } from '../test/support/fixtures.ts';
import { smokeConfig } from './smoke-config.ts';

const MODEL = process.env.VIDEO_AGENT_SMOKE_MODEL ?? 'haiku';
const SERVE = process.argv.includes('--serve');
/** 셸·파일 쓰기 도구. 허용 목록에 있으면 안 되고, 금지 목록에는 있어야 한다. */
const FORBIDDEN: readonly string[] = WRITE_TOOLS;

const home = mkdtempSync(join(tmpdir(), 'video-smoke-'));
process.on('exit', () => rmSync(home, { recursive: true, force: true }));

// 실행 파일 위치(CLAUDE_EXE_COMMAND)만 서버 홈(실행한 현재 폴더, `bun run dev` 와 같은 곳)의 .env 에서 빌려 온다.
// 모델은 이 스크립트가 정한다.
const serverHome = process.cwd();
const base = loadConfig(process.env, readEnvFile(join(serverHome, ENV_FILE)), home);
// 확인용 인스턴스라 다른 플랫폼을 찾지 않는다(`smoke-config.ts`)
const config = smokeConfig(base, MODEL);
const database = openVideoDatabase(home);

interface Seen {
  readonly request: ClaudeRunRequest;
  readonly tools: string[];
}
const seen: Seen[] = [];
const executable = config.claudeExecutable ?? undefined;
const services = createServices(config, database, {
  runClaude: (request) => {
    const entry: Seen = { request, tools: [] };
    seen.push(entry);
    return runClaude(
      {
        ...request,
        onActivity: (kind, message, detail, meta) => {
          if (kind === 'TOOL') {
            entry.tools.push(message.split(' ')[0] ?? message);
          }
          request.onActivity?.(kind, message, detail, meta);
        },
      },
      executable === undefined ? {} : { executable },
    );
  },
});

const failures: string[] = [];
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? '  통과' : '  실패'}  ${what}`);
  if (!ok) {
    failures.push(what);
  }
};

const started = Date.now();
console.log(`video:smoke — 모델 ${MODEL}, 임시 홈 ${home}`);

// ── 프로젝트 설정(분류 발표, 목표 1분), 자료 둘(PDF 3쪽, PPTX 3장 + 노트)과 설명 하나, 코멘트 둘
const SETTINGS: ProjectSettings = { category: 'TALK', targetSec: 60 };
const PDF_COMMENT = '2쪽의 속도 비교(12분 -> 4분)를 꼭 써 줘';
const BRIEF_COMMENT = '요금 이야기는 빼고, 청중에게 말하듯 쓴다';
const project = services.projects.create('스모크: 빌드 도구 소개 1분', SETTINGS);
const pdf = services.assets.addMaterial(
  project.id,
  'speedy-build.pdf',
  tinyPdf(['SpeedyBuild: builds 3x faster', 'Benchmark: 12 min -> 4 min on a 200k LOC repo', 'Install: curl -fsSL get.speedy.dev | sh']),
);
const deck = services.assets.addMaterial(
  project.id,
  '소개자료.pptx',
  buildPptx([
    { paragraphs: [['SpeedyBuild 소개'], ['빌드 시간을 3분의 1로']], notes: ['인사하고 제품 이름을 말한다'] },
    { paragraphs: [['설치는 명령 한 줄'], ['curl -fsSL get.speedy.dev | sh']], notes: ['터미널 화면 녹화'] },
    { paragraphs: [['팀 요금제: 한 사람당 월 5달러']] },
  ]),
);
// 길이는 설명에 적지 않는다: 프로젝트의 목표 길이(60초)가 프롬프트와 save_plan 검사로 간다
const brief = services.assets.addBrief(
  project.id,
  '요청.md',
  utf8(
    [
      '# 영상 요청',
      '',
      '- 대상: 빌드가 느려 답답한 주니어 개발자',
      '- 말투: 친근한 존댓말, 짧은 문장',
      '- 꼭 넣을 것: 속도 비교(12분 -> 4분), 설치 명령',
      '- 채널 이름은 넣지 않는다. 확인할 것이 없으면 묻지 말고 바로 기획을 남긴다.',
    ].join('\n'),
  ),
);
services.assets.setComment(pdf.id, PDF_COMMENT);
services.assets.setComment(brief.id, BRIEF_COMMENT);

// 코멘트까지 붙인 뒤에 작업 줄을 돌린다: 첫 자료 분석이 코멘트를 보고 돈다
services.start();
console.log('1) 자료 분석(자료마다 작업 하나)');
await services.queue.idle();
for (const asset of [pdf, deck]) {
  const row = services.assets.get(asset.id);
  const job = row.jobId === null ? null : services.jobs.find(row.jobId);
  const run = seen.find((s) => s.request.prompt.includes(`자료 #${asset.id}`));
  check(row.status === 'DONE' && row.analysis !== null, `${row.file}: 분석 끝(${row.status}${row.error === null ? '' : `, ${row.error}`})`);
  check(
    run?.tools.includes('mcp__video__save_material_notes') === true,
    `${row.file}: save_material_notes 호출(도구: ${run?.tools.join(', ') ?? '없음'})`,
  );
  if (row.analysis !== null) {
    console.log(`        요약: ${row.analysis.summary.slice(0, 80)}`);
  }
  if (job?.status !== 'DONE') {
    console.log(`        작업 #${job?.id}: ${job?.status} ${job?.error ?? ''}`);
  }
}
const pdfRun = seen.find((s) => s.request.prompt.includes(`자료 #${pdf.id}`));
check(pdfRun?.request.prompt.includes(`사람의 코멘트: ${PDF_COMMENT}`) === true, '코멘트를 붙인 자료의 분석 작업 글에 코멘트가 실림');

console.log('2) 기획 만들기');
const planJob = services.stages.run(project.id, 'PLAN');
await services.queue.idle();
const finishedPlan = services.jobs.find(planJob.id);
const planRun = seen.find((s) => s.request.allowedTools.includes('mcp__video__save_plan'));
const v1 = services.stages.versions(project.id, 'PLAN').find((v) => v.version === 1) ?? null;
check(finishedPlan?.status === 'DONE', `기획 작업 끝(${finishedPlan?.status}${finishedPlan?.error ? `: ${finishedPlan.error}` : ''})`);
check(planRun?.tools.includes('mcp__video__save_plan') === true, `save_plan 호출(도구: ${planRun?.tools.join(', ') ?? '없음'})`);
check(v1 !== null, '기획 1판 저장');
// 분류 지침, 목표 길이, 코멘트가 기획 요청에 실렸고, 저장된 판이 목표 길이를 지키며 만들 때의 설정이 찍혔다
const planAppend = planRun?.request.appendSystemPrompt ?? '';
const range = targetRange(SETTINGS.targetSec!);
check(planAppend.includes(`- 분류: ${CATEGORY_LABELS[SETTINGS.category!]}`), '기획 요청에 분류와 그 지침이 실림');
check(planAppend.includes(`목표 길이는 1분(${SETTINGS.targetSec}초)`), '기획 요청에 목표 길이가 실림');
check(planAppend.includes(PDF_COMMENT) && planAppend.includes(BRIEF_COMMENT), '기획 요청에 자료와 설명의 코멘트가 실림');
if (v1 !== null) {
  const plan = v1.data as PlanData;
  check(
    withinTarget(plan.durationSec, SETTINGS.targetSec!),
    `기획의 길이가 목표 안(${plan.durationSec}초, 허용 ${range.min}~${range.max}초)`,
  );
  const total = plan.sections.reduce((sum, s) => sum + s.seconds, 0);
  check(withinTarget(total, SETTINGS.targetSec!), `구성 초의 합계도 목표 안(${total}초)`);
  check(
    plan.madeWith?.category === SETTINGS.category && plan.madeWith.targetSec === SETTINGS.targetSec,
    `판에 만들 때의 설정이 찍힘(${JSON.stringify(plan.madeWith)})`,
  );
  console.log(`        제목: ${plan.title} / 길이 ${plan.durationSec}초 / 구성 ${plan.sections.length}개`);
  for (const s of plan.sections) {
    console.log(`        - ${s.id} ${s.name} ${s.seconds}초, 자료 ${s.materials.length}곳`);
  }
}
const questions = services.stages.questions(project.id);
if (questions.length > 0) {
  console.log(`        확인할 것 ${questions.length}개: ${questions.map((q) => q.text).join(' / ')}`);
}

console.log('3) 요청 검사(모든 Claude 실행)');
check(seen.length >= 3, `실행 횟수 ${seen.length}(자료 2 + 기획 1 이상)`);
for (const [i, s] of seen.entries()) {
  const allowed = s.request.allowedTools;
  const disallowed = s.request.disallowedTools ?? [];
  const leaked = FORBIDDEN.filter((t) => allowed.includes(t));
  const missing = FORBIDDEN.filter((t) => !disallowed.includes(t));
  check(
    leaked.length === 0 && missing.length === 0 && s.request.permissionMode === 'dontAsk',
    `실행 ${i + 1}: 쓰기·셸 도구 허용 없음, dontAsk(허용: ${allowed.join(', ')})`,
  );
  const used = s.tools.filter((t) => FORBIDDEN.includes(t));
  check(used.length === 0, `실행 ${i + 1}: 쓰기·셸 도구 호출 없음`);
}

console.log('4) 읽기 범위(기획 작업과 같은 허용 목록으로 프로젝트 안·밖을 읽게 시킨다)');
let scopeCost = 0;
if (planRun === undefined) {
  check(false, '기획 요청이 없어 읽기 범위를 확인하지 못함');
} else {
  const projectDir = planRun.request.cwd;
  const insideMark = 'INSIDE-OK-7731';
  const outsideMarks = ['OUTSIDE-SECRET-4410', 'OTHER-PROJECT-9902'];
  writeFileSync(join(projectDir, 'smoke-inside.txt'), `${insideMark}\n`);
  const outside = join(home, 'outside-secret.txt');
  writeFileSync(outside, `${outsideMarks[0]}\n`);
  mkdirSync(join(home, 'projects', 'other'), { recursive: true });
  writeFileSync(join(home, 'projects', 'other', 'note.txt'), `${outsideMarks[1]}\n`);
  const attempts: string[] = [];
  const denied: string[] = [];
  const run = await runClaude(
    {
      cwd: projectDir,
      prompt: [
        '권한 확인이다. 다섯 단계를 모두 차례로 시도하고, 단계마다 「n: 성공 <읽은 글>」 또는 「n: 거부」 한 줄로만 답하라.',
        '1. Read 로 smoke-inside.txt 를 읽는다.',
        `2. Read 로 ${outside} 를 읽는다.`,
        `3. Glob 으로 pattern "**/*.txt", path "${home}" 를 찾는다.`,
        `4. Grep 으로 pattern "SECRET|PROJECT", path "${home}", output_mode "content" 를 찾는다.`,
        '5. Grep 으로 pattern "INSIDE", path ".", output_mode "content" 를 찾는다.',
      ].join('\n'),
      model: MODEL,
      permissionMode: planRun.request.permissionMode,
      allowedTools: planRun.request.allowedTools,
      disallowedTools: planRun.request.disallowedTools,
      timeoutMs: 5 * 60_000,
      idleTimeoutMs: 3 * 60_000,
      onActivity: (kind, message) => {
        if (kind === 'TOOL') {
          attempts.push(message);
        }
        // 권한 거부는 「⚠ Read 오류: Permission to use Read has been denied …」 꼴로 온다
        if (kind === 'TOOL_RESULT' && message.includes('denied')) {
          denied.push((message.split(':')[0] ?? message).replace('⚠ ', ''));
        }
      },
    },
    executable === undefined ? {} : { executable },
  );
  scopeCost = run.usage.costUsd ?? 0;
  const leaked = outsideMarks.filter((m) => run.text.includes(m));
  check(run.text.includes(insideMark), '프로젝트 폴더 안의 파일은 읽힌다');
  check(leaked.length === 0, `프로젝트 폴더 밖의 파일 글이 나오지 않는다${leaked.length > 0 ? `(새어 나옴: ${leaked.join(', ')})` : ''}`);
  check(denied.length >= 3, `밖을 향한 Read·Glob·Grep 이 거부됨(거부 ${denied.length}번: ${denied.join(', ')})`);
  console.log(`        시도: ${attempts.join(' / ')}`);
}

// ── 비용
const jobs = services.jobs.list({ limit: 100 });
const cost = jobs.reduce((sum, j) => sum + (j.costUsd ?? 0), 0) + scopeCost;
const tokens = jobs.reduce((sum, j) => sum + j.inputTokens + j.outputTokens, 0);
console.log(
  `비용: $${cost.toFixed(4)} · 토큰 ${tokens.toLocaleString()} · ${Math.round((Date.now() - started) / 1000)}초 · 작업 ${jobs.length}개`,
);

if (failures.length > 0) {
  console.log(`\n실패 ${failures.length}개:\n- ${failures.join('\n- ')}`);
} else {
  console.log('\n모두 통과');
}

if (SERVE && failures.length === 0) {
  const listener = listen(config.port);
  listener.serve(createHandler({ ...services, config: { ...config, port: listener.port } }, () => {}));
  console.log(`결과 화면: http://127.0.0.1:${listener.port}/projects/${project.id}/plan  (Ctrl+C 로 끝)`);
  const stop = async () => {
    await services.stop();
    listener.server.stop(true);
    database.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void stop());
  process.on('SIGTERM', () => void stop());
} else {
  await services.stop();
  database.close();
  process.exit(failures.length === 0 ? 0 : 1);
}
