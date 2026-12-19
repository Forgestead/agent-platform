import { describe, expect, test } from 'bun:test';

import { cutString, TOOL_DETAIL_MAX, toolInputDetail } from '../src/claude/tool-detail.ts';
import { JobStore, MAX_DETAIL } from '../src/jobs/store.ts';
import { openJobsDatabase } from './support/jobs-db.ts';

/**
 * 도구 상세(`claude/tool-detail.ts`): 어떤 입력이든 상한 안의 온전한 JSON 이고, 작업 줄에 저장해도 JSON 으로 남는다
 * (검수 2-1: 상한을 넘은 상세가 저장 때 앞뒤만 남아 깨졌다).
 */

interface Detail {
  readonly toolUseId: string;
  readonly name: string;
  readonly truncated?: boolean;
  readonly input?: Record<string, unknown>;
  readonly inputChars?: number;
  readonly inputPreview?: string;
}

const parse = (s: string) => JSON.parse(s) as Detail;

/**
 * 검수 재현 입력. MultiEdit 10건(글 3,000자씩): 전체 60,421자, 옛 구현의 상세 40,781자.
 * 맞춤 도구의 1,900자 글 15개: 28,612자(옛 구현은 하나도 줄이지 않았다).
 */
const multiEdit = {
  file_path: '/abs/a.ts',
  edits: Array.from({ length: 10 }, (_, i) => ({ old_string: `o${i}`.repeat(1500), new_string: `n${i}`.repeat(1500) })),
};
const customItems = { items: Array.from({ length: 15 }, () => 'x'.repeat(1900)) };

/** 여러 꼴의 큰 입력(도구 이름, 입력). */
const shapes: [string, Record<string, unknown>][] = [
  ['MultiEdit', multiEdit],
  ['mcp__research__save', customItems],
  ['Write', { file_path: '/abs/big.txt', content: 'y'.repeat(30_000) }],
  // 짧은 글이 아주 많다(글을 줄여도 안 들어간다)
  ['mcp__research__save', { rows: Array.from({ length: 3_000 }, (_, i) => ({ id: i, note: `메모 ${i}` })) }],
  // 이스케이프로 두 배 이상 길어지는 글(따옴표·줄바꿈·백슬래시·제어 문자)
  ['mcp__research__save', { quoted: Array.from({ length: 12 }, () => '"\\\n\t\u0001'.repeat(800)) }],
  // 한글·이모지(서로게이트 쌍)
  ['mcp__research__save', { text: Array.from({ length: 20 }, () => '한글😀'.repeat(600)) }],
  // 아주 긴 Bash 명령과 긴 설명
  ['Bash', { command: `python train.py ${'--flag "값" '.repeat(5_000)}`, description: 'd'.repeat(9_000) }],
  // 깊게 중첩된 입력
  ['mcp__research__save', { nested: JSON.parse(`${'{"a":'.repeat(200)}"${'z'.repeat(25_000)}"${'}'.repeat(200)}`) as unknown }],
];

describe('도구 상세의 상한', () => {
  test('상한 안의 입력은 그대로(줄임 표시 없음)', () => {
    const d = toolInputDetail('t1', 'Bash', { command: 'ls -la', description: '목록' });
    expect(d).toBe('{"toolUseId":"t1","name":"Bash","input":{"command":"ls -la","description":"목록"}}');
  });

  test('상세 상한은 작업 이벤트 본문 상한보다 작다(저장 때 잘리지 않는다)', () => {
    expect(TOOL_DETAIL_MAX).toBeLessThan(MAX_DETAIL);
  });

  test('재현: MultiEdit(옛 상세 40,781자), 맞춤 도구 28,612자도 상한 안의 JSON 이고 칸마다 앞뒤를 남긴다', () => {
    expect(JSON.stringify({ toolUseId: 't1', name: 'MultiEdit', input: multiEdit }).length).toBe(60_421);
    expect(JSON.stringify({ toolUseId: 't2', name: 'mcp__research__save', input: customItems }).length).toBe(28_612);
    const edit = parse(toolInputDetail('t1', 'MultiEdit', multiEdit));
    expect(edit.truncated).toBe(true);
    const first = (edit.input!.edits as { old_string: string; new_string: string }[])[0]!;
    expect(first.old_string).toStartWith('o0o0');
    expect(first.old_string).toEndWith('o0o0');
    expect(first.old_string).toContain('…(3000자 중 가운데');
    expect(edit.input!.file_path).toBe('/abs/a.ts');
    const items = parse(toolInputDetail('t2', 'mcp__research__save', customItems)).input!.items as string[];
    expect(items).toHaveLength(15);
    expect(items[0]).toContain('…(1900자 중 가운데');
  });

  test('어떤 꼴이든 상한 이하의 온전한 JSON 이고, id·이름은 그대로다', () => {
    for (const [name, input] of shapes) {
      const d = toolInputDetail('toolu_x', name, input);
      expect(d.length, name).toBeLessThanOrEqual(TOOL_DETAIL_MAX);
      const parsed = parse(d);
      expect(parsed).toMatchObject({ toolUseId: 'toolu_x', name, truncated: true });
    }
  });

  test('짧은 글이 너무 많으면 입력 대신 원래 길이와 입력 JSON 의 앞부분을 남긴다', () => {
    const d = parse(toolInputDetail('t3', 'mcp__research__save', shapes[3]![1]));
    expect(d.input).toBeUndefined();
    expect(d.inputChars).toBeGreaterThan(TOOL_DETAIL_MAX);
    expect(d.inputPreview).toStartWith('{"toolUseId":"t3","name":"mcp__research__save","input":{"rows":[{"id":0');
  });

  test('Bash 명령은 상한 안이면 다른 칸을 줄여서라도 온전히 남긴다', () => {
    const command = `python train.py ${'--epochs 3 '.repeat(1_400)}`.trim(); // 약 15,400자
    const d = parse(toolInputDetail('t4', 'Bash', { command, description: 'd'.repeat(8_000) }));
    expect(d.input!.command).toBe(command);
    expect(d.input!.description as string).toContain('…(8000자 중 가운데');
  });

  test('Bash 명령 자체가 상한을 넘으면 그 명령도 앞뒤를 남겨 줄인다', () => {
    const command = `echo start ${'x'.repeat(40_000)} end`;
    const d = toolInputDetail('t5', 'Bash', { command });
    expect(d.length).toBeLessThanOrEqual(TOOL_DETAIL_MAX);
    const kept = parse(d).input!.command as string;
    expect(kept).toStartWith('echo start');
    expect(kept).toEndWith(' end');
    expect(kept.length).toBeGreaterThan(15_000); // 남은 자리를 거의 다 쓴다
  });

  // 연구 보드 보류 1건(agent-core PR #1 3차 검수): 따옴표가 많은 17,000자 명령은 1,648자만 남았고, 20,000자 명령은
  // 미리보기로 넘어가 명령이 빠졌다. 넘친 길이(이스케이프한 글자)를 원래 글자 수에서 빼던 탓이다.
  test('따옴표가 많은 아주 긴 Bash 명령도 남은 자리를 거의 다 쓴다(17,000자, 20,000자, 40,000자)', () => {
    for (const size of [17_000, 20_000, 40_000]) {
      const body = '"a"'.repeat(Math.ceil(size / 3)).slice(0, size - 'echo  end'.length);
      const command = `echo ${body} end`;
      const d = toolInputDetail('t7', 'Bash', { command });
      expect(d.length, String(size)).toBeLessThanOrEqual(TOOL_DETAIL_MAX);
      const parsed = parse(d);
      expect(parsed.inputPreview, String(size)).toBeUndefined();
      const kept = parsed.input!.command as string;
      expect(kept, String(size)).toStartWith('echo "a"');
      expect(kept, String(size)).toEndWith(' end');
      // `"a"` 세 글자가 JSON 에서 다섯 글자이므로 원래 글로는 상한의 5분의 3 가까이(약 10,800자) 남는다
      expect(kept.length, String(size)).toBeGreaterThan(10_500);
      expect(d.length, String(size)).toBeGreaterThan(TOOL_DETAIL_MAX - 50);
    }
  });

  test('직렬화할 수 없는 입력도 이벤트를 남긴다', () => {
    const loop: Record<string, unknown> = { a: 1 };
    loop.self = loop;
    expect(parse(toolInputDetail('t6', 'mcp__x__y', loop))).toEqual({ toolUseId: 't6', name: 'mcp__x__y', truncated: true });
  });

  test('글 줄이기: 앞 절반과 끝 절반, 가운데에 원래 길이', () => {
    expect(cutString('abcdefghij', 4)).toBe('ab…(10자 중 가운데 6자 줄임)…ij');
    expect(cutString('abc', 4)).toBe('abc');
  });
});

test('작업 줄에 저장한 도구 상세도 JSON 으로 읽힌다(재현 입력 포함)', async () => {
  const d = await openJobsDatabase();
  try {
    const store = new JobStore(d.db);
    const job = store.insert({ scope: 'p1', kind: 'A', title: 't' });
    for (const [name, input] of shapes) {
      const row = store.appendEvent(job.id, 'TOOL', name, toolInputDetail('toolu_s', name, input), 'toolu_s');
      expect(row.detail!.length, name).toBeLessThanOrEqual(MAX_DETAIL);
      expect(parse(row.detail!).toolUseId, name).toBe('toolu_s');
    }
  } finally {
    d.close();
  }
});
