import { expect, test } from 'bun:test';

import { reproRows, shortCommit } from '../src/screens/experiments/repro.ts';

const c = 'abcdef0123456789abcdef0123456789abcdef01';

test('실행 전: 값 없이 「실행하면 적습니다」', () => {
  expect(reproRows({ reproduction: null, runInfo: null }).map((r) => [r.label, r.value ?? r.empty])).toEqual([
    ['난수 시드', '없음'],
    ['프로젝트 커밋', '실행하면 적습니다'],
    ['OS', '실행하면 적습니다'],
  ]);
});

test('기록: 시드, 커밋 앞 12자와 커밋하지 않은 변경, git 저장소가 아닌 폴더', () => {
  const rows = reproRows({
    reproduction: { commands: [], environment: [], seed: '42' },
    runInfo: { gitCommit: c, gitDirty: true, platform: 'darwin arm64' },
  });
  expect(rows.map((r) => r.value)).toEqual(['42', `${shortCommit(c)} (커밋하지 않은 변경 있음)`, 'darwin arm64']);
  expect(shortCommit(c)).toBe('abcdef012345');
  const noGit = reproRows({ reproduction: null, runInfo: { gitCommit: null, gitDirty: null, platform: 'linux x64' } });
  expect(noGit[1]).toMatchObject({ value: null, empty: 'git 저장소가 아닙니다' });
});
