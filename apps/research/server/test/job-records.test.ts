import type { JobEventRow } from '@forgestead/agent-core/jobs/schema.ts';
import { expect, test } from 'bun:test';

import { editedFiles, fileEdits, recordCounts } from '../src/jobs/job-records.ts';

const ROOT = '/work/study';
let nextId = 1;

/** 실행기가 내는 꼴의 TOOL 이벤트(상세 = 도구 id·이름·입력 JSON, core tool-detail). */
function tool(id: string, name: string, input: Record<string, unknown>): JobEventRow {
  return row('TOOL', `${name} …`, JSON.stringify({ toolUseId: id, name, input }), id);
}

function failed(id: string): JobEventRow {
  return row('TOOL_RESULT', '⚠ Permission to edit has been denied', null, id);
}

function row(kind: JobEventRow['kind'], message: string, detail: string | null, toolUseId: string | null): JobEventRow {
  return { id: nextId++, jobId: 1, at: new Date(0), kind, message, detail, toolUseId };
}

test('고친 파일: 성공한 Edit, Write 의 경로를 폴더 기준 상대 경로로, 처음 고친 차례대로 한 번씩', () => {
  const events = [
    tool('t1', 'Write', { file_path: `${ROOT}/notes/idea.md`, content: '…' }),
    tool('t2', 'Read', { file_path: `${ROOT}/src/model.py` }),
    tool('t3', 'Edit', { file_path: `${ROOT}/src/model.py`, old_string: 'a', new_string: 'b' }),
    tool('t4', 'Edit', { file_path: `${ROOT}/notes/idea.md`, old_string: 'c', new_string: 'd' }),
    tool('t5', 'Edit', { file_path: 'draft/paper.tex', old_string: 'e', new_string: 'f' }),
    tool('t6', 'MultiEdit', { file_path: `${ROOT}/RESEARCH.md`, edits: [] }),
  ];
  expect(editedFiles(events, ROOT)).toEqual(['notes/idea.md', 'src/model.py', 'draft/paper.tex', 'RESEARCH.md']);
});

test('고친 파일: 이름이 .. 로 시작하는 폴더 안 파일(..notes/x.md)은 밖이 아니다', () => {
  const events = [
    tool('d1', 'Write', { file_path: `${ROOT}/..notes/x.md`, content: '' }),
    tool('d2', 'Write', { file_path: `${ROOT}/...md`, content: '' }),
    tool('d3', 'Write', { file_path: `${ROOT}/..`, content: '' }),
  ];
  expect(editedFiles(events, ROOT)).toEqual(['..notes/x.md', '...md']);
});

test('고친 파일: 거부되거나 실패한 편집(⚠ 결과), 폴더 밖, 경로를 모르는 것, 깨진 상세는 뺀다', () => {
  const events = [
    tool('a', 'Edit', { file_path: `${ROOT}/references/paper.pdf`, old_string: 'x', new_string: 'y' }),
    failed('a'),
    tool('b', 'Write', { file_path: `${ROOT}/../outside.txt`, content: '' }),
    tool('c', 'Write', { file_path: '/etc/hosts', content: '' }),
    tool('d', 'Write', { file_path: ROOT, content: '' }),
    tool('e', 'Write', { content: '' }),
    row('TOOL', 'Write …', JSON.stringify({ toolUseId: 'f', name: 'Write', truncated: true, inputChars: 30_000, inputPreview: '{' }), 'f'),
    row('TOOL', 'Write …', '{깨짐', 'g'),
    row('TOOL', 'Write …', null, 'h'),
    tool('i', 'Write', { file_path: `${ROOT}/ok.md`, content: '' }),
  ];
  expect(editedFiles(events, ROOT)).toEqual(['ok.md']);
});

test('기록 수는 그대로: 성공한 맞춤 도구만, 내장 도구는 세지 않는다', () => {
  const events = [
    tool('r1', 'mcp__research__record_finding', { text: '발견' }),
    tool('r2', 'mcp__research__record_finding', { text: '' }),
    failed('r2'),
    tool('r3', 'Edit', { file_path: `${ROOT}/a.md` }),
  ];
  expect(recordCounts(events)).toEqual({ record_finding: 1 });
});

test('바뀐 내용: Edit, MultiEdit 는 앞뒤 조각, Write 는 쓴 내용. 실패, 폴더 밖, 읽기는 빼고 줄인 입력은 표시한다', () => {
  const events = [
    tool('w', 'Write', { file_path: `${ROOT}/notes/idea.md`, content: '# 생각\n' }),
    tool('r', 'Read', { file_path: `${ROOT}/src/model.py` }),
    tool('e', 'Edit', { file_path: `${ROOT}/src/model.py`, old_string: 'lr = 1e-3', new_string: 'lr = 3e-4' }),
    tool('m', 'MultiEdit', {
      file_path: `${ROOT}/RESEARCH.md`,
      edits: [
        { old_string: 'a', new_string: 'b' },
        { old_string: 'c', new_string: 'd' },
      ],
    }),
    tool('x', 'Edit', { file_path: `${ROOT}/references/p.md`, old_string: 'x', new_string: 'y' }),
    failed('x'),
    tool('o', 'Write', { file_path: '/etc/hosts', content: 'bad' }),
    row(
      'TOOL',
      'Edit …',
      JSON.stringify({
        toolUseId: 't',
        name: 'Edit',
        truncated: true,
        input: { file_path: `${ROOT}/big.txt`, old_string: 'a…b', new_string: 'c' },
      }),
      't',
    ),
  ];
  expect(fileEdits(events, ROOT)).toEqual([
    { path: 'notes/idea.md', kind: 'write', hunks: [{ before: '', after: '# 생각\n' }], truncated: false },
    { path: 'src/model.py', kind: 'edit', hunks: [{ before: 'lr = 1e-3', after: 'lr = 3e-4' }], truncated: false },
    {
      path: 'RESEARCH.md',
      kind: 'edit',
      hunks: [
        { before: 'a', after: 'b' },
        { before: 'c', after: 'd' },
      ],
      truncated: false,
    },
    { path: 'big.txt', kind: 'edit', hunks: [{ before: 'a…b', after: 'c' }], truncated: true },
  ]);
});
