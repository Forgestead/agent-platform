import { expect, test } from 'bun:test';

import {
  buildCommand,
  isProtected,
  parseEntries,
  parseProfiles,
  parseRegistry,
  scopeChangeNeedsApproval,
  totalCells,
} from '../src/harness/governance.ts';
import { knownIds, readSnapshot } from '../src/harness/snapshot.ts';

const CHARTER = `# 핵심 주장

## CC 핵심 주장
- 위상: 핵심
- 문장: 신뢰도 구간별 대응이 연쇄 장애를 줄인다

설명 문단은 필드가 아니다.
- 이 줄도 필드가 아니다: 값

## H2 하위 주장 둘
- 위상: 하위
`;

test('기준 문서 항목: `## ID 제목` 아래 `- 키: 값`, 다른 줄이 오면 필드 읽기를 멈춘다', () => {
  const entries = parseEntries(CHARTER);
  expect(entries.map((e) => e.id)).toEqual(['CC', 'H2']);
  expect(entries[0]?.fields).toEqual({ 위상: '핵심', 문장: '신뢰도 구간별 대응이 연쇄 장애를 줄인다' });
  expect(entries[1]?.title).toBe('하위 주장 둘');
});

test('규칙 등록부 표를 번호, 상태로 읽는다', () => {
  const rules = parseRegistry(`| 번호 | 위치 | 상태 | 제목 |
|---|---|---|---|
| R1 | CLAUDE.md | 유효 | 작업 연결 |
| R2 | CLAUDE.md | 유효 | 사람 승인 |
`);
  expect(rules.map((r) => r.number)).toEqual([1, 2]);
  expect(rules[0]?.status).toBe('유효');
});

test('보호 파일: 핵심 주장, 판정 기준, 규칙, 지침 폴더, 훅, CI, CLAUDE.md', () => {
  for (const p of [
    'governance/charter.md',
    'governance/criteria.md',
    'governance/agents/manager.md',
    '.githooks/pre-commit',
    '.github/workflows/x.yml',
    'CLAUDE.md',
  ]) {
    expect(isProtected(p)).toBe(true);
  }
  for (const p of ['governance/evidence.md', 'governance/scope.md', 'docs/paper/draft.md', 'governance/agentsx.md']) {
    expect(isProtected(p)).toBe(false);
  }
});

test('범위 대장: 후속 항목 추가만 승인 없이, 지우기, 분류 바꾸기, 본류 추가는 승인(R7)', () => {
  const before = '## SC1 본류 항목\n- 분류: 본류\n\n## SC2 후속 항목\n- 분류: 후속\n';
  expect(scopeChangeNeedsApproval(before, `${before}\n## SC3 새 후속\n- 분류: 후속\n`)).toEqual([]);
  expect(scopeChangeNeedsApproval(before, `${before}\n## SC3 새 본류\n- 분류: 본류\n`)).toHaveLength(1);
  expect(scopeChangeNeedsApproval(before, '## SC1 본류 항목\n- 분류: 본류\n')[0]).toContain('SC2 를 지웠습니다');
  expect(scopeChangeNeedsApproval(before, before.replace('- 분류: 후속', '- 분류: 최소 처리'))[0]).toContain('분류를 후속 에서 최소 처리');
});

const PROFILES = JSON.stringify({
  profiles: [
    {
      id: 'batch',
      command: ['python3', 'run.py', '--ledger', '{runDir}/ledger.jsonl'],
      params: {
        policies: { flag: '--policies', default: 'A,B' },
        repeats: { flag: '--repeats', default: '3', pattern: '^[0-9]{1,3}$' },
        dryRun: { flag: '--dry-run', switch: true },
      },
      progress: { ledger: '{runDir}/ledger.jsonl', key: 'cell', totalFrom: ['policies', 'repeats'] },
    },
  ],
});

test('실험 프로필: 명령은 argv 로 만들고, 모르는 인자와 규칙 밖 값은 거부한다', () => {
  const [p] = parseProfiles(PROFILES);
  if (p === undefined) {
    throw new Error('프로필 없음');
  }
  const built = buildCommand(p, { repeats: '5', dryRun: 'true' }, 'results/r1');
  expect(built.command).toEqual([
    'python3',
    'run.py',
    '--ledger',
    'results/r1/ledger.jsonl',
    '--policies',
    'A,B',
    '--repeats',
    '5',
    '--dry-run',
  ]);
  expect(built.params).toEqual({ policies: 'A,B', repeats: '5', dryRun: 'true' });
  expect(() => buildCommand(p, { workers: '2' }, 'r')).toThrow('없는 인자');
  expect(() => buildCommand(p, { policies: 'A;rm -rf /' }, 'r')).toThrow('맞지 않습니다');
  expect(() => buildCommand(p, { repeats: '1000' }, 'r')).toThrow('맞지 않습니다');
  expect(totalCells(p, { policies: 'A,B,C' })).toBe(9);
  expect(() => parseProfiles('{"profiles":[{"id":"x"}]}')).toThrow('command');
});

test('스냅숏: charter 가 없으면 쓸 수 없는 폴더, 아는 ID 는 주장, 범위, 근거, 기준', async () => {
  const files: Record<string, string> = {
    'governance/charter.md': CHARTER,
    'governance/scope.md': '## SC1 범위\n- 분류: 본류\n',
    'governance/experiments.json': PROFILES,
  };
  const snap = await readSnapshot(async (p) => files[p] ?? null);
  expect(snap.present).toBe(true);
  expect([...knownIds(snap)].sort()).toEqual(['CC', 'H2', 'SC1']);
  expect(snap.profiles).toEqual([{ id: 'batch', label: 'batch' }]);
  expect((await readSnapshot(async () => null)).present).toBe(false);
});
