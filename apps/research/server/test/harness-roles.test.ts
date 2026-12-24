import { expect, test } from 'bun:test';

import { ROLES, WORKER_ROLES } from '../src/api/harness.ts';
import { createHarnessServer, type HarnessToolHost } from '../src/harness/harness-tools.ts';
import { systemPrompt } from '../src/harness/prompts.ts';
import { protectedEdits, requestForRole, ROLE_SPECS } from '../src/harness/roles.ts';

const host = {} as HarnessToolHost;
const base = {
  cwd: '/tmp/wt',
  projectRoot: '/tmp/study',
  prompt: 'p',
  appendSystemPrompt: 's',
  server: createHarnessServer(host, []),
  resumeSessionId: null,
  model: null,
  effort: null,
  allowedDomains: ['arxiv.org'],
  allowProtected: false,
};

test('검증 에이전트: 편집 도구 금지, 셸은 작업 트리 전체 쓰기 금지, 보고서 도구만(R5)', () => {
  const r = requestForRole({ ...base, role: 'verifier', tempDir: '/tmp/ra-x' });
  expect(r.disallowedTools).toContain('Edit');
  expect(r.disallowedTools).toContain('Write');
  expect(r.allowedTools).toContain('mcp__harness__file_report');
  expect(r.allowedTools).not.toContain('mcp__harness__submit_work');
  expect(r.sandbox?.filesystem?.denyWrite).toContain('/tmp/wt');
  expect(r.model).toBe('opus');
});

test('결론을 가린 검증: 계산한 값만 내고, 만든 쪽의 폴더와 git 기록을 셸에 열지 않는다(R4)', () => {
  const r = requestForRole({
    ...base,
    role: 'verifier',
    tempDir: '/tmp/ra-x',
    cwd: '/tmp/blind',
    blind: { hide: ['/tmp/study', '/tmp/wt'] },
  });
  expect(r.allowedTools).toContain('mcp__harness__record_blind');
  expect(r.allowedTools).not.toContain('mcp__harness__file_report');
  expect(r.sandbox?.filesystem?.denyRead).toEqual(expect.arrayContaining(['/tmp/study', '/tmp/wt']));
  expect(r.sandbox?.filesystem?.allowRead).toContain('/tmp/blind');
  expect(r.sandbox?.filesystem?.allowRead?.some((p) => p.endsWith('/.git'))).toBe(false);
});

test('투고처를 읽는 차례만 원고 점검에 웹이 있고, 셸이 있는 역할에는 웹을 주지 못한다', () => {
  const web = (extra: { web?: boolean }) => requestForRole({ ...base, role: 'reviewer', tempDir: null, ...extra }).allowedTools ?? [];
  expect(web({})).not.toContain('WebFetch');
  expect(web({ web: true })).toEqual(expect.arrayContaining(['WebFetch', 'WebSearch']));
  expect(() => requestForRole({ ...base, role: 'analysis', tempDir: '/tmp/ra-x', web: true })).toThrow('웹 도구');
});

test('작업자: 보호 파일 편집은 승인 없이는 금지, 승인된 작업은 풀린다(R2)', () => {
  const r = requestForRole({ ...base, role: 'writer', tempDir: null });
  for (const rule of protectedEdits()) {
    expect(r.disallowedTools).toContain(rule);
  }
  expect(r.disallowedTools).toContain('Bash');
  const ok = requestForRole({ ...base, role: 'writer', tempDir: null, allowProtected: true });
  expect(ok.disallowedTools).not.toContain('Edit(/governance/charter.md)');
});

test('셸 있는 작업자는 웹이 없고, 샌드박스 쓰기 금지에 보호 파일이 든다', () => {
  for (const role of WORKER_ROLES) {
    const spec = ROLE_SPECS[role];
    const r = requestForRole({ ...base, role, tempDir: spec.sandbox ? '/tmp/ra-x' : null });
    const tools = r.allowedTools ?? [];
    const shell = tools.includes('Bash');
    const web = tools.includes('WebSearch') || tools.includes('WebFetch');
    expect(shell && web).toBe(false);
    if (shell) {
      expect(r.sandbox?.filesystem?.denyWrite?.some((p) => p.endsWith('governance/charter.md'))).toBe(true);
    }
  }
});

test('모든 역할이 서재를 조회하고, 조회한 것을 쓰는 규칙을 안다', () => {
  const snap = { present: true, charter: [], evidence: [], scope: [], criteria: [], rules: [], profiles: [] };
  for (const role of ROLES) {
    expect(ROLE_SPECS[role].tools, role).toContain('find_papers');
    expect(systemPrompt(role, null, snap), role).toContain('「확인됨」만 근거로 쓴다');
  }
});

test('Manager: 읽기와 작업 맡기기, 승인 요청만. 편집과 셸은 없다', () => {
  const r = requestForRole({ ...base, role: 'manager', tempDir: null });
  expect(r.allowedTools).toContain('mcp__harness__assign_task');
  expect(r.disallowedTools).toEqual(expect.arrayContaining(['Bash', 'Edit', 'Write']));
  expect(r.sandbox).toBeNull();
});

test('점검 에이전트: 읽고 의견만 낸다. 일을 맡기거나 승인을 올리지 못한다', () => {
  const r = requestForRole({ ...base, role: 'auditor', tempDir: null });
  expect(r.allowedTools).toEqual(expect.arrayContaining(['mcp__harness__file_audit', 'mcp__harness__file_gate']));
  expect(r.allowedTools?.some((t) => /assign_task|request_approval|submit_work/.test(t))).toBe(false);
  expect(r.disallowedTools).toEqual(expect.arrayContaining(['Bash', 'Edit', 'Write']));
});

test('샌드박스 역할은 임시 폴더 없이 요청을 만들지 않는다', () => {
  expect(() => requestForRole({ ...base, role: 'experiment', tempDir: null })).toThrow('임시 폴더');
});
