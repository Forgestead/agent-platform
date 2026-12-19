import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { parseVersion, probeVersion } from '../src/claude/probe.ts';

/** 토큰 없는 확인(`claude/probe.ts`). 실제 Claude Code 대신 이 런타임(Bun)의 `--version` 으로 본다. */
describe('버전 확인', () => {
  test('--version 이 답하면 성공과 출력', async () => {
    const r = await probeVersion(process.execPath);
    expect(r.ok).toBe(true);
    expect(r.message).toBe(`Claude Code CLI ${Bun.version}`);
    expect(r.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  test('실행 파일이 없으면 실패로 답한다(던지지 않는다)', async () => {
    const r = await probeVersion(join(tmpdir(), 'agent-core-no-such-claude'));
    expect(r.ok).toBe(false);
    expect(r.message).toStartWith('실행 실패');
  });

  test('출력에서 버전만', () => {
    expect(parseVersion('2.1.336 (Claude Code)')).toBe('2.1.336');
    expect(parseVersion('없음')).toBeNull();
  });
});
