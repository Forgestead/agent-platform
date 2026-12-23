import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';

import { envValue, isBlank, readEnvFile, splitCsv } from '../src/config/env.ts';

/** dev `test/config.test.ts` 의 「.env 읽기」 묶음을 옮긴 것. */
const dir = mkdtempSync(join(tmpdir(), 'agent-core-config-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('.env 읽기', () => {
  test('주석·따옴표·빈 값·공백을 처리한다', () => {
    const file = join(dir, '.env');
    const lines = [
      '# 주석',
      '',
      'ISSUE_URL=http://git.example  # 뒤 주석',
      'QUOTED="a b"',
      'EMPTY=',
      '  SPACED = v ',
      '# OFF=1',
      'no-equals',
    ];
    writeFileSync(file, lines.join('\n'), 'utf8');
    const m = readEnvFile(file);
    expect(m.get('ISSUE_URL')).toBe('http://git.example');
    expect(m.get('QUOTED')).toBe('a b');
    expect(m.get('EMPTY')).toBe('');
    expect(m.get('SPACED')).toBe('v');
    expect(m.has('OFF')).toBe(false);
    expect(readEnvFile(join(dir, 'missing')).size).toBe(0);
  });

  test('값 없이 주석만 있으면 빈 값이다(주석 글이 값이 되지 않는다) — # 으로 시작하는 값은 따옴표로', () => {
    const file = join(dir, 'empty-comment.env');
    writeFileSync(
      file,
      ['USAGE_CREDENTIALS_FILE=                  # 비우면 ~/.claude/.credentials.json', 'TAB=\t# 설명', 'HASH="#abc"'].join('\n'),
      'utf8',
    );
    const m = readEnvFile(file);
    expect(m.get('USAGE_CREDENTIALS_FILE')).toBe('');
    expect(m.get('TAB')).toBe('');
    expect(m.get('HASH')).toBe('#abc');
  });

  test('CRLF 줄바꿈과 값 안의 $ 를 그대로 읽는다', () => {
    const file = join(dir, 'crlf.env');
    writeFileSync(file, 'A=1\r\nB=pa$$word$HOME\r\n', 'utf8');
    const m = readEnvFile(file);
    expect(m.get('A')).toBe('1');
    expect(m.get('B')).toBe('pa$$word$HOME');
  });

  test('따옴표 안의 # 은 값이고, 닫는 따옴표 뒤의 # 은 주석이다', () => {
    const file = join(dir, 'quoted.env');
    const lines = ['PW="a #b"', "SINGLE='x # y'", 'AFTER="a" # 주석 "d"', 'INNER="a"b"', 'OPEN="a #b', 'EMPTY_Q=""', 'HASH=a#b'];
    writeFileSync(file, lines.join('\n'), 'utf8');
    const m = readEnvFile(file);
    expect(m.get('PW')).toBe('a #b');
    expect(m.get('SINGLE')).toBe('x # y');
    expect(m.get('AFTER')).toBe('a');
    expect(m.get('INNER')).toBe('a"b');
    // 닫지 않은 따옴표는 감싼 값이 아니다: 주석을 자르고 따옴표는 그대로 둔다
    expect(m.get('OPEN')).toBe('"a');
    expect(m.get('EMPTY_Q')).toBe('');
    expect(m.get('HASH')).toBe('a#b');
  });

  test('OS 환경변수가 .env 보다 앞서고, 비어 있으면 .env 를 쓴다', () => {
    const fileEnv = new Map([
      ['K', 'file'],
      ['ONLY_FILE', 'f'],
    ]);
    expect(envValue({ K: 'os' }, fileEnv, 'K')).toBe('os');
    expect(envValue({ K: '  ' }, fileEnv, 'K')).toBe('file');
    expect(envValue({}, fileEnv, 'ONLY_FILE')).toBe('f');
    expect(envValue({}, fileEnv, 'NONE')).toBeUndefined();
  });

  test('쉼표 목록과 빈 값', () => {
    expect(splitCsv(' a , ,b ')).toEqual(['a', 'b']);
    expect(splitCsv('')).toEqual([]);
    expect(splitCsv(undefined)).toEqual([]);
    expect(isBlank(' \t')).toBe(true);
    expect(isBlank(null)).toBe(true);
    expect(isBlank('x')).toBe(false);
  });
});
