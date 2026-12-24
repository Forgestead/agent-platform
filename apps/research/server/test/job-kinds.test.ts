import { mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createSdkMcpServer } from '@anthropic-ai/claude-agent-sdk';
import { expect, test } from 'bun:test';

import { JOB_KINDS } from '../src/api/research.ts';
import {
  APP_MANAGED_DIRS,
  APP_MANAGED_EDITS,
  AUTORUN_EDITS,
  AUTORUN_PATHS,
  IDLE_TIMEOUT_MS,
  KINDS,
  NO_SHELL_EDITS,
  requestFor,
  SANDBOX_KINDS,
  sandboxDenyWrite,
  SERVER_FETCH_TOOLS,
} from '../src/jobs/kinds.ts';
import { sharedClaudeTempDirs } from '../src/jobs/run-temp.ts';
import { SANDBOX_DENY_READ, SHELL_HOME_READS } from '../src/jobs/shell-reads.ts';

const MIN = 60_000;
const r = (name: string) => `mcp__research__${name}`;
const READ = ['Read(./**)', 'Grep(./**)', 'Glob(./**)'];
const MD = ['Edit(/RESEARCH.md)', 'Write(/RESEARCH.md)'];
const EDIT = ['Edit(./**)', 'Write(./**)'];

const RUN_TEMP = '/tmp/ra-abc123';

/** 표의 요청. 샌드박스 종류에는 처리기처럼 그 실행만의 임시 폴더를 준다. */
function request(kind: (typeof JOB_KINDS)[number], effort?: string | null, cwd = '/work/study') {
  return requestFor(kind, {
    cwd,
    prompt: 'p',
    appendSystemPrompt: 'ctx',
    server: createSdkMcpServer({ name: 'research', tools: [] }),
    resumeSessionId: 'S1',
    model: 'haiku',
    ...(effort === undefined ? {} : { effort }),
    allowedDomains: ['pypi.org', 'arxiv.org'],
    ...(KINDS[kind].sandbox ? { tempDir: RUN_TEMP } : {}),
  });
}

test('샌드박스 종류는 SANDBOX_KINDS(CHAT_RUN, EXP_RUN, EXP_VERIFY)이고, 그 종류만 임시 폴더(CLAUDE_CODE_TMPDIR)와 그 안의 git 설정(GIT_CONFIG_GLOBAL)을 넘긴다', () => {
  expect(JOB_KINDS.filter((k) => KINDS[k].sandbox)).toEqual([...SANDBOX_KINDS]);
  expect([...SANDBOX_KINDS]).toEqual(['CHAT_RUN', 'EXP_RUN', 'EXP_VERIFY']);
  for (const kind of JOB_KINDS) {
    // 셸의 git 은 홈의 ~/.gitconfig 대신 그 실행의 임시 폴더에 서버가 만든 설정을 읽는다(shell-git.ts)
    expect(request(kind).extraEnv, kind).toEqual(
      KINDS[kind].sandbox ? { CLAUDE_CODE_TMPDIR: RUN_TEMP, GIT_CONFIG_GLOBAL: `${RUN_TEMP}/gitconfig` } : undefined,
    );
  }
});

test('샌드박스 종류에 임시 폴더(tempDir)가 없으면 요청을 만들지 않는다(공용 /tmp/claude-<uid> 를 쓰게 되므로)', () => {
  const args = {
    cwd: '/work/study',
    prompt: 'p',
    appendSystemPrompt: '',
    server: createSdkMcpServer({ name: 'research', tools: [] }),
    resumeSessionId: null,
    model: null,
    allowedDomains: [],
  };
  // 종류가 합집합이면 타입이 가리지 못해 실행 때 던진다(종류를 적어 부르면 타입 오류)
  for (const kind of SANDBOX_KINDS) {
    expect(() => requestFor(kind as (typeof JOB_KINDS)[number], args), kind).toThrow('tempDir');
    expect(() => requestFor(kind as (typeof JOB_KINDS)[number], { ...args, tempDir: null }), kind).toThrow('tempDir');
  }
  expect(requestFor('STATUS', args).extraEnv).toBeUndefined();
});

test('공용 Claude 임시 폴더는 uid 로 /tmp, /private/tmp 꼴 둘. uid 가 없는 OS(Windows)는 없음', () => {
  expect(sharedClaudeTempDirs(501)).toEqual(['/tmp/claude-501', '/private/tmp/claude-501']);
  expect(sharedClaudeTempDirs(null)).toEqual([]);
});

test('생각 수준(RESEARCH_AGENT_EFFORT)은 모든 작업 요청에 그대로 실린다. 없으면 null(Claude Code 기본)', () => {
  for (const kind of JOB_KINDS) {
    expect(request(kind, 'high').effort, kind).toBe('high');
    expect(request(kind).effort, kind).toBeNull();
  }
});

/** 설계 5.3 의 표 그대로(허용 목록은 최소). */
const TABLE = {
  OVERVIEW: { allowed: [...READ, ...MD, r('set_stage'), r('add_todo')], mode: 'dontAsk', timeout: 20 * MIN, resume: null },
  ANALYZE: { allowed: [...READ, r('save_paper_analysis'), r('record_finding')], mode: 'dontAsk', timeout: 20 * MIN, resume: null },
  COMPARE: {
    allowed: [...READ, r('set_comparison_axes'), r('save_comparison'), r('save_positioning'), r('record_finding')],
    mode: 'dontAsk',
    timeout: 60 * MIN,
    resume: null,
  },
  // 검증은 원문만 읽고 기록 하나만 남긴다. 다른 기록 도구가 없다
  VERIFY: { allowed: [...READ, r('save_verification')], mode: 'dontAsk', timeout: 20 * MIN, resume: null },
  CLAIM_CHECK: { allowed: [...READ, r('find_papers'), r('save_claim_check')], mode: 'dontAsk', timeout: 30 * MIN, resume: null },
  SEARCH: { allowed: ['WebSearch', 'WebFetch', ...READ, r('add_candidate')], mode: 'dontAsk', timeout: 40 * MIN, resume: null },
  CHAT: {
    allowed: [
      ...READ,
      ...EDIT,
      'WebSearch',
      'WebFetch',
      ...[
        'save_paper_analysis',
        'save_comparison',
        'save_positioning',
        'set_comparison_axes',
        'add_candidate',
        'record_finding',
        'add_todo',
        'set_stage',
        'propose_experiment',
        'start_work',
        'record_decision',
        'find_papers',
        'find_records',
      ].map(r),
    ],
    mode: 'acceptEdits',
    timeout: 30 * MIN,
    resume: 'S1',
  },
  CHAT_RUN: {
    allowed: [
      ...READ,
      ...EDIT,
      'Bash',
      // add_candidate 없음: 서버가 그 URL 을 샌드박스 밖에서 받아온다(SERVER_FETCH_TOOLS)
      ...[
        'save_paper_analysis',
        'save_comparison',
        'save_positioning',
        'set_comparison_axes',
        'record_finding',
        'add_todo',
        'set_stage',
        'propose_experiment',
        'start_work',
        'record_decision',
        'find_papers',
        'find_records',
      ].map(r),
    ],
    mode: 'acceptEdits',
    timeout: 30 * MIN,
    resume: 'S1',
  },
  EXP_PLAN: {
    allowed: [...READ, r('find_papers'), r('find_records'), r('propose_experiment')],
    mode: 'dontAsk',
    timeout: 20 * MIN,
    resume: 'S1',
  },
  EXP_RUN: {
    allowed: [...READ, ...EDIT, 'Bash', r('record_experiment_result'), r('record_finding')],
    mode: 'acceptEdits',
    timeout: 120 * MIN,
    resume: 'S1',
  },
  // 실행한 세션과 다른 새 세션. 편집 도구가 없고 결과는 도구 하나로만 남긴다
  EXP_VERIFY: { allowed: [...READ, 'Bash', r('save_experiment_check')], mode: 'dontAsk', timeout: 40 * MIN, resume: null },
  STATUS: { allowed: [...READ, r('set_stage'), r('add_todo'), r('record_finding')], mode: 'dontAsk', timeout: 20 * MIN, resume: null },
  // 새 연구 시작하기: 읽고 기록만 한다. 후보와 초안이 한 세션을 이어 쓴다
  CLAIMS: { allowed: ['WebSearch', 'WebFetch', ...READ, r('propose_claims')], mode: 'dontAsk', timeout: 20 * MIN, resume: 'S1' },
  DIRECTION: { allowed: [...READ, r('save_direction')], mode: 'dontAsk', timeout: 20 * MIN, resume: 'S1' },
} as const;

for (const kind of JOB_KINDS) {
  test(`${kind}: 도구, 권한, 상한, 세션이 표대로`, () => {
    const req = request(kind);
    const want = TABLE[kind];
    expect(req.allowedTools).toEqual([...want.allowed]);
    expect(req.permissionMode).toBe(want.mode);
    expect(req.timeoutMs).toBe(want.timeout);
    expect(req.idleTimeoutMs).toBe(IDLE_TIMEOUT_MS);
    expect(req.resumeSessionId).toBe(want.resume);
    expect(req.cwd).toBe('/work/study');
    // 검증 두 가지만 설정과 상관없이 모델을 고정한다
    expect(req.model).toBe(kind === 'VERIFY' || kind === 'EXP_VERIFY' ? 'opus' : 'haiku');
    expect(req.appendSystemPrompt).toBe('ctx');
    expect(Object.keys(req.mcpServers ?? {})).toEqual(['research']);
  });
}

test('무응답 상한은 10분', () => {
  expect(IDLE_TIMEOUT_MS).toBe(10 * MIN);
});

test('셸은 샌드박스 작업(CHAT_RUN, EXP_RUN)에만: 나머지는 Bash 를 허용하지 않고 이름으로 막는다', () => {
  for (const kind of JOB_KINDS) {
    const req = request(kind);
    const shell = req.allowedTools.filter((t) => t === 'Bash' || t.startsWith('Bash('));
    if (KINDS[kind].sandbox) {
      expect(shell).toEqual(['Bash']);
      expect(req.disallowedTools).not.toContain('Bash');
    } else {
      expect(shell, kind).toEqual([]);
      expect(req.disallowedTools, kind).toContain('Bash');
    }
    expect(req.disallowedTools, kind).toContain('NotebookEdit');
  }
});

test('대화 두 종류와 EXP_RUN 밖의 쓰기는 RESEARCH.md 경로 규칙뿐: 이름만으로 Edit, Write 를 허용하지 않는다', () => {
  for (const kind of JOB_KINDS.filter((k) => k !== 'EXP_RUN' && k !== 'CHAT' && k !== 'CHAT_RUN')) {
    const req = request(kind);
    expect(
      req.allowedTools.filter((t) => t === 'Edit' || t === 'Write'),
      kind,
    ).toEqual([]);
    const rules = req.allowedTools.filter((t) => t.startsWith('Edit(') || t.startsWith('Write('));
    expect(rules, kind).toEqual(KINDS[kind].writesResearchMd ? MD : []);
  }
  expect(KINDS.OVERVIEW.writesResearchMd).toBe(true);
});

test('CHAT 은 폴더 안 파일을 고친다(acceptEdits): 셸은 금지 목록에 그대로, 앱이 관리하는 references/, experiments/ 는 편집 금지', () => {
  const req = request('CHAT');
  expect(req.permissionMode).toBe('acceptEdits');
  expect(req.allowedTools.filter((t) => t.startsWith('Edit(') || t.startsWith('Write('))).toEqual(EDIT);
  // acceptEdits 는 폴더 안 mkdir, rm, mv, cp, sed 같은 셸 명령도 자동 승인한다 — Bash 금지가 먼저 걸려야 한다
  expect(req.allowedTools.filter((t) => t === 'Bash' || t.startsWith('Bash('))).toEqual([]);
  expect(req.disallowedTools).toEqual(['NotebookEdit', 'Bash', ...APP_MANAGED, ...AUTORUN, ...NO_SHELL]);
  expect(req.sandbox).toBeNull();
});

// 편집 금지 목록을 고정한다. 폴더 자체도 막는다(셸의 mv, rm -rf 가 폴더째 옮기거나 지우지 못하게)
const APP_MANAGED = ['Edit(/references)', 'Edit(/references/**)', 'Edit(/experiments)', 'Edit(/experiments/**)'];
// 나중에 저절로 실행되는 자리(편집 도구는 샌드박스 밖에서 쓴다): git 훅과 설정, Claude Code, 편집기 설정, direnv
// git 이 설정으로 읽는 다른 자리(작업 트리별 설정, 서브모듈의 git 폴더, 연결된 작업 트리)는 폴더째(Linux 샌드박스의
// denyWrite 는 끝의 /** 말고 와일드카드가 듣지 않는다)
const AUTORUN_REL = [
  '.git/hooks',
  '.git/config',
  '.git/config.worktree',
  '.git/modules',
  '.git/worktrees',
  '.claude',
  '.vscode',
  '.idea',
  '.envrc',
];
const AUTORUN = AUTORUN_REL.flatMap((d) => [`Edit(/${d})`, `Edit(/${d}/**)`]);
// 셸이 없는 「웹」만: .git 전체와 .venv/bin. 셸이 있는 종류는 셸이 써야 하는 자리다(git commit, venv, pip 설치)
const NO_SHELL = ['Edit(/.git)', 'Edit(/.git/**)', 'Edit(/.venv/bin)', 'Edit(/.venv/bin/**)'];

test('편집 금지 목록은 상수 그대로다', () => {
  expect([...APP_MANAGED_EDITS]).toEqual(APP_MANAGED);
  expect([...AUTORUN_EDITS]).toEqual(AUTORUN);
  expect([...NO_SHELL_EDITS]).toEqual(NO_SHELL);
  expect([...AUTORUN_PATHS]).toEqual(AUTORUN_REL);
  expect([...APP_MANAGED_DIRS]).toEqual(['references', 'experiments']);
});

test('셸 쓰기 금지(denyWrite)는 절대 경로로 직접 넣는다: 「실행」은 앱 관리 폴더와 저절로 실행되는 자리, 실험 실행은 저절로 실행되는 자리만', () => {
  // SDK 옵션의 Edit 금지는 셸(샌드박스)에 닿지 않았다(smoke 실측) — 같은 자리를 denyWrite 에 둔다
  const denyWrite = (kind: (typeof JOB_KINDS)[number], cwd = '/work/study') => request(kind, undefined, cwd).sandbox?.filesystem?.denyWrite;
  expect(denyWrite('CHAT_RUN')).toEqual([...['references', 'experiments'], ...AUTORUN_REL].map((r) => `/work/study/${r}`));
  // 실험 실행은 experiments/ 의 그 실험 폴더에 쓴다
  expect(denyWrite('EXP_RUN')).toEqual(AUTORUN_REL.map((r) => `/work/study/${r}`));
  expect(KINDS.CHAT.shellDenyWrites).toEqual([]);
  // 등록한 경로에 링크가 끼어 있으면 실제 경로에도 넣는다(셸은 실제 경로로도 쓴다)
  const real = realpathSync(mkdtempSync(join(tmpdir(), 'ra-root-')));
  const link = `${real}-link`;
  symlinkSync(real, link);
  try {
    expect(denyWrite('EXP_RUN', link)).toEqual([...AUTORUN_REL.map((r) => `${link}/${r}`), ...AUTORUN_REL.map((r) => `${real}/${r}`)]);
  } finally {
    rmSync(link, { force: true });
    rmSync(real, { recursive: true, force: true });
  }
});

test('CHAT_RUN(대화의 「실행」)은 셸과 편집이 있고 웹 도구는 금지, 샌드박스에서 돈다. 한 실행에 셸과 웹 도구를 같이 두지 않는다', () => {
  const req = request('CHAT_RUN');
  expect(req.permissionMode).toBe('acceptEdits');
  expect(req.allowedTools.filter((t) => t.startsWith('Edit(') || t.startsWith('Write('))).toEqual(EDIT);
  expect(req.allowedTools).toContain('Bash');
  expect(req.disallowedTools).toEqual(['NotebookEdit', 'WebSearch', 'WebFetch', ...APP_MANAGED, ...AUTORUN]);
  // 샌드박스는 실험 실행과 같고, 셸 쓰기 금지에 앱 관리 폴더가 더 있다
  const { filesystem, ...rest } = req.sandbox ?? {};
  const { filesystem: expFs, ...expRest } = request('EXP_RUN').sandbox ?? {};
  expect(rest).toEqual(expRest);
  expect(filesystem).toEqual({ ...expFs, denyWrite: ['/work/study/references', '/work/study/experiments', ...(expFs?.denyWrite ?? [])] });
  for (const kind of JOB_KINDS) {
    const allowed = request(kind).allowedTools;
    const both = allowed.includes('Bash') && allowed.some((t) => t === 'WebSearch' || t === 'WebFetch');
    expect(both, kind).toBe(false);
  }
});

test('셸이 있는 종류에는 서버가 URL 을 받아오는 도구가 없다(셸이 읽은 것을 URL 에 실어 샌드박스 밖으로 내보내지 못하게)', () => {
  expect([...SERVER_FETCH_TOOLS]).toEqual(['add_candidate']);
  for (const kind of JOB_KINDS) {
    const spec = KINDS[kind];
    if (request(kind).allowedTools.includes('Bash')) {
      expect(
        spec.researchTools.filter((t) => SERVER_FETCH_TOOLS.includes(t)),
        kind,
      ).toEqual([]);
    }
  }
  // 「웹」과 검색은 그대로 후보를 남긴다
  expect(KINDS.CHAT.researchTools).toContain('add_candidate');
  expect(KINDS.SEARCH.researchTools).toContain('add_candidate');
});

test('편집 금지 경로는 파일을 고치는 종류에만, 꼴은 Edit(/…) 하나(Write(경로) 금지는 Claude Code 에서 아무 호출에도 걸리지 않는다)', () => {
  const expected: Partial<Record<(typeof JOB_KINDS)[number], readonly string[]>> = {
    CHAT: [...APP_MANAGED, ...AUTORUN, ...NO_SHELL],
    CHAT_RUN: [...APP_MANAGED, ...AUTORUN],
    // 실험은 experiments/ 에 결과를 쓴다. 저절로 실행되는 자리만 막는다
    EXP_RUN: AUTORUN,
  };
  for (const kind of JOB_KINDS) {
    const deny = request(kind).disallowedTools ?? [];
    expect(
      deny.filter((t) => t.startsWith('Write(')),
      kind,
    ).toEqual([]);
    expect(
      deny.filter((t) => t.startsWith('Edit(')),
      kind,
    ).toEqual([...(expected[kind] ?? [])]);
    // 편집 도구가 있는 종류는 모두 저절로 실행되는 자리를 막는다
    const edits = request(kind).allowedTools.includes('Edit(./**)');
    expect(
      AUTORUN.every((r) => deny.includes(r)),
      kind,
    ).toBe(edits);
  }
});

test('읽기와 편집 도구는 어느 작업에서도 이름만으로 허용하지 않는다: 작업 폴더 안(./**) 규칙뿐', () => {
  // 이름만 허용하면 폴더 밖도 읽히고(웹 도구로 내보낼 수 있다) EXP_RUN 의 편집은 폴더 밖에도 써진다(smoke 실측)
  const fileTools = ['Read', 'Grep', 'Glob', 'Edit', 'Write'];
  for (const kind of JOB_KINDS) {
    const req = request(kind);
    expect(
      req.allowedTools.filter((t) => fileTools.includes(t)),
      kind,
    ).toEqual([]);
    for (const rule of req.allowedTools.filter((t) => fileTools.some((n) => t.startsWith(`${n}(`)))) {
      expect(rule, kind).toMatch(/^(Read|Grep|Glob|Edit|Write)\((\.\/\*\*|\/RESEARCH\.md)\)$/);
    }
  }
  expect(request('EXP_RUN').allowedTools.filter((t) => t.startsWith('Edit(') || t.startsWith('Write('))).toEqual(EDIT);
});

test('샌드박스 allowRead 는 프로젝트 폴더의 등록한 경로와 실제 경로를 둘 다 연다(경로에 링크가 끼어 있을 때)', () => {
  const real = realpathSync(mkdtempSync(join(tmpdir(), 'ra-root-')));
  const link = `${real}-link`;
  symlinkSync(real, link);
  try {
    const allowRead = (cwd: string) => request('EXP_RUN', undefined, cwd).sandbox?.filesystem?.allowRead ?? [];
    expect(allowRead(link)).toEqual([link, real, ...SHELL_HOME_READS]);
    // 링크가 없으면 하나만, 폴더가 없으면 등록한 경로만
    expect(allowRead(real)).toEqual([real, ...SHELL_HOME_READS]);
    expect(allowRead('/no/such/study')).toEqual(['/no/such/study', ...SHELL_HOME_READS]);
  } finally {
    rmSync(link, { force: true });
    rmSync(real, { recursive: true, force: true });
  }
});

test('샌드박스 작업은 샌드박스(허용 도메인, 홈 읽기 금지와 프로젝트 폴더 다시 열기, Bash 자동 허용, 밖 실행 금지)를 넘기고 웹 도구를 막는다. 나머지는 샌드박스 없음', () => {
  // 샌드박스는 기본으로 읽기를 막지 않는다: 셸이 읽은 것을 폴더나 대화 기록에 남기면 웹 도구가 있는 작업이 내보낼 수 있다.
  // 그래서 홈 전체를 막고 프로젝트 폴더와 비밀이 없는 도구 자리만 allowRead 로 다시 연다. 홈의 비밀 자리(core
  // HOME_SECRET_PATHS 와 SHELL_EXTRA_SECRETS)는 넓은 allowRead 안에서도 막힌 채이도록 따로 둔다. 뒤의
  // 둘은 Claude Code 공용 임시 폴더. 경로 꼴은 샌드박스 것(`~/` 홈 기준, `/` 절대 경로). smoke 로 실측했다
  const uid = process.getuid?.();
  const denyRead = [
    '~/',
    '~/.ssh',
    '~/.config/gh',
    '~/.git-credentials',
    '~/.netrc',
    '~/.aws',
    '~/.claude/.credentials.json',
    '~/.npmrc',
    '~/.docker/config.json',
    '~/.gnupg',
    '~/.pypirc',
    // git XDG 자격 증명과 세 제품의 플랫폼 알림 폴더 기본 자리(알림에 토큰이 든다). core 0.1.3 부터 core 목록에 있다
    '~/.config/git/credentials',
    '~/.forgestead',
    // SHELL_EXTRA_SECRETS: core 에 없는 비밀 자리(넓은 allowRead 안에서도 막히고, 프로젝트의 셸 읽기 경로 검사에 쓴다)
    '~/.claude',
    '~/.claude.json',
    '~/Library/Keychains',
    '~/.local/share/keyrings',
    '~/.cache/huggingface/token',
    '~/.huggingface/token',
    '~/.cargo/credentials',
    '~/.cargo/credentials.toml',
    '~/.local/share/uv/credentials',
    '~/.julia/servers',
    '~/.bunfig.toml',
    '~/.yarnrc.yml',
    '~/.kube',
    '~/.config/gcloud',
    '~/.azure',
    '~/.m2/settings.xml',
    '~/.gradle/gradle.properties',
    '~/.terraform.d/credentials.tfrc.json',
    '~/.pgpass',
    '~/.my.cnf',
    ...(uid === undefined ? [] : [`/tmp/claude-${uid}`, `/private/tmp/claude-${uid}`]),
  ];
  expect(SANDBOX_DENY_READ).toEqual(denyRead);
  // 다시 여는 홈 자리: 비밀이 없는 도구 자리만, 넓은 상위 폴더(~/.local, ~/.cache 전체) 없이. git 설정(~/.gitconfig,
  // ~/.config/git)은 열지 않는다: 토큰이 들 수 있고, 셸이 읽은 것은 다음 「웹」 차례가 볼 수 있다
  expect(SHELL_HOME_READS).toEqual([
    '~/.pyenv',
    '~/.conda',
    '~/miniconda3',
    '~/anaconda3',
    '~/miniforge3',
    '~/.local/bin',
    '~/.local/lib',
    '~/.local/share/uv',
    '~/.local/share/pipx',
    '~/.local/pipx',
    '~/Library/Python',
    '~/.cache/pip',
    '~/.cache/uv',
    '~/.cache/huggingface/hub',
    '~/.cache/torch',
    '~/.nvm',
    '~/.bun',
    '~/.cargo/bin',
    '~/.cargo/registry',
    '~/.rustup',
    '~/.sdkman',
    '~/.julia',
    '~/Library/R',
  ]);
  // 다시 여는 자리는 어느 것도 비밀 자리를 품지 않는다(품으면 그 비밀은 정확한 금지로 막혀 있어야 한다)
  for (const read of SHELL_HOME_READS) {
    for (const secret of denyRead.filter((d) => d.startsWith('~/') && d !== '~/')) {
      if (secret.startsWith(`${read}/`)) {
        expect(SANDBOX_DENY_READ, `${read} 안의 ${secret}`).toContain(secret);
      }
      expect(read.startsWith(`${secret}/`) || read === secret, `${read} 는 비밀 자리 ${secret} 안`).toBe(false);
    }
  }
  for (const kind of JOB_KINDS) {
    const req = request(kind);
    if (KINDS[kind].sandbox) {
      expect(req.sandbox, kind).toEqual({
        enabled: true,
        failIfUnavailable: true,
        autoAllowBashIfSandboxed: true,
        allowUnsandboxedCommands: false,
        network: { allowedDomains: ['pypi.org', 'arxiv.org'] },
        filesystem: {
          denyRead,
          allowRead: ['/work/study', ...SHELL_HOME_READS],
          denyWrite: sandboxDenyWrite('/work/study', KINDS[kind].shellDenyWrites),
        },
      });
      expect(req.disallowedTools?.slice(0, 3), kind).toEqual(['NotebookEdit', 'WebSearch', 'WebFetch']);
    } else {
      expect(req.sandbox, kind).toBeNull();
    }
  }
});
