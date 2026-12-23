import type { JobEventRow } from '@forgestead/agent-core/jobs/schema.ts';
import { expect, test } from 'bun:test';

import { commandTimeline, tailLines } from '../src/experiment/commands.ts';

let nextId = 1;
const at = (ms: number) => new Date(1_700_000_000_000 + ms);
function ev(kind: JobEventRow['kind'], ms: number, message: string, detail: string | null, toolUseId: string | null): JobEventRow {
  return { id: nextId++, jobId: 1, at: at(ms), kind, message, detail, toolUseId };
}
const tool = (id: string, name: string, input: Record<string, unknown>, ms: number) =>
  ev('TOOL', ms, `${name} ${String(input.command ?? '')}`, JSON.stringify({ toolUseId: id, name, input }), id);

test('Bash 호출과 결과를 도구 id 로 짝지어 명령, 출력, 걸린 시간을 뽑는다', () => {
  const events = [
    ev('INFO', 0, '▶ 시작', null, null),
    tool('t1', 'Bash', { command: 'python3 sum.py', description: '제곱합 계산' }, 100),
    tool('t2', 'Read', { file_path: '/x/plan.md' }, 150),
    tool('t3', 'Bash', { command: 'ls missing' }, 2000),
    ev('TOOL_RESULT', 2100, '⚠ Bash 오류: No such file', 'ls: missing: No such file or directory', 't3'),
    ev('TOOL_RESULT', 1600, '↳ 385', '385\n', 't1'),
    tool('t4', 'Bash', { command: 'sleep-ish' }, 3000),
  ];
  const runs = commandTimeline(events);
  expect(runs.map((r) => r.command)).toEqual(['python3 sum.py', 'ls missing', 'sleep-ish']);
  expect(runs[0]).toMatchObject({ id: 't1', description: '제곱합 계산', durationMs: 1500, ok: true, outputTail: '385', moreLines: 0 });
  expect(runs[1]).toMatchObject({ ok: false, durationMs: 100, outputTail: 'ls: missing: No such file or directory', description: null });
  // 아직 결과가 없으면 도는 중
  expect(runs[2]).toMatchObject({ ok: null, durationMs: null, outputTail: '' });
});

test('종료 코드: 오류 아닌 결과는 0, 오류는 본문 머리의 Exit code, 거부(명령이 돌지 않음)와 도는 중은 null', () => {
  const runs = commandTimeline([
    tool('a', 'Bash', { command: 'python3 -c "print(1)"' }, 0),
    ev('TOOL_RESULT', 10, '↳ 1', '1\n', 'a'),
    tool('b', 'Bash', { command: 'pytest' }, 20),
    ev('TOOL_RESULT', 30, '⚠ Bash 오류: Exit code 2 | collected 0 items', 'Exit code 2\ncollected 0 items', 'b'),
    tool('c', 'Bash', { command: 'echo x > ../out.txt' }, 40),
    ev(
      'TOOL_RESULT',
      50,
      '⚠ Bash 오류: Exit code 1 | operation not permitted',
      'Exit code 1\n(eval):1: operation not permitted: ../out.txt',
      'c',
    ),
    tool('d', 'Bash', { command: 'rm -rf /' }, 60),
    ev('TOOL_RESULT', 70, '⚠ Bash 오류: Permission to use Bash has been denied.', 'Permission to use Bash has been denied.', 'd'),
    tool('e', 'Bash', { command: 'sleep 100' }, 80),
  ]);
  expect(runs.map((r) => [r.command, r.ok, r.exitCode, r.denied])).toEqual([
    ['python3 -c "print(1)"', true, 0, false],
    ['pytest', false, 2, false],
    ['echo x > ../out.txt', false, 1, false],
    ['rm -rf /', false, null, true],
    ['sleep 100', null, null, false],
  ]);
});

test('출력은 끝 20줄만, 남은 줄 수를 알려 준다', () => {
  const out = Array.from({ length: 35 }, (_, i) => `line ${i + 1}`).join('\n');
  const runs = commandTimeline([tool('a', 'Bash', { command: 'seq' }, 0), ev('TOOL_RESULT', 10, '↳ line 1', `${out}\n\n`, 'a')]);
  expect(runs[0]?.outputTail.split('\n')).toEqual(Array.from({ length: 20 }, (_, i) => `line ${i + 16}`));
  expect(runs[0]?.moreLines).toBe(15);
  expect(tailLines('', 20)).toEqual({ tail: '', more: 0 });
});

test('입력이 너무 길어 줄인 상세(inputPreview)와 깨진 상세도 다룬다', () => {
  const truncated = ev(
    'TOOL',
    0,
    'Bash python3 -c ...',
    JSON.stringify({ toolUseId: 'b', name: 'Bash', truncated: true, inputChars: 50000, inputPreview: '{"command":"python3 -c ...' }),
    'b',
  );
  const broken = ev('TOOL', 5, 'Bash x', '{not json', 'c');
  const runs = commandTimeline([truncated, broken]);
  expect(runs.length).toBe(1);
  expect(runs[0]?.command).toBe('{"command":"python3 -c ...');
});
