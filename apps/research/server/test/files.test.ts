import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import { CHART_POINTS, chartOf, csvChart } from '../src/experiment/csv-chart.ts';
import { contentTypeOf, csvPreview, fileKind, listExperimentFiles, parseCsv, projectFile, textPreview } from '../src/experiment/files.ts';
import { type Fixture, fixture } from './support/fixture.ts';

let f: Fixture;
beforeEach(() => {
  f = fixture();
});
afterEach(() => f.cleanup());

const DIR = 'experiments/001-squares';

test('실험 폴더 파일 목록: 그림, csv, 그 밖 종류와 크기. 숨김과 가상환경은 건너뛴다', () => {
  const p = f.project();
  const base = join(p.root, DIR);
  mkdirSync(join(base, 'fig'), { recursive: true });
  mkdirSync(join(base, '.venv'));
  mkdirSync(join(base, '__pycache__'));
  writeFileSync(join(base, 'result.csv'), 'a,b\n1,2\n');
  writeFileSync(join(base, 'fig', 'loss.PNG'), 'png');
  writeFileSync(join(base, 'fig', 'curve.svg'), '<svg/>');
  writeFileSync(join(base, 'run.py'), 'print(1)');
  writeFileSync(join(base, '.hidden'), 'x');
  writeFileSync(join(base, '.venv', 'pyvenv.cfg'), 'x');
  writeFileSync(join(base, '__pycache__', 'a.pyc'), 'x');
  const files = listExperimentFiles(p.root, DIR);
  expect(files.map((x) => [x.name, x.kind]).sort()).toEqual([
    ['fig/curve.svg', 'image'],
    ['fig/loss.PNG', 'image'],
    ['result.csv', 'csv'],
    ['run.py', 'text'],
  ]);
  expect(files.find((x) => x.name === 'result.csv')).toMatchObject({ path: `${DIR}/result.csv`, size: 8 });
  expect(listExperimentFiles(p.root, 'experiments/999-none')).toEqual([]);
});

test('실험이 도는 중 읽을 수 없는 폴더나 정보를 못 읽는 파일이 있어도 목록 전체가 실패하지 않고 건너뛴다', () => {
  const p = f.project();
  const base = join(p.root, DIR);
  mkdirSync(join(base, 'closed'), { recursive: true });
  mkdirSync(join(base, 'nostat'));
  writeFileSync(join(base, 'result.csv'), 'a\n1\n');
  writeFileSync(join(base, 'closed', 'x.txt'), 'x');
  writeFileSync(join(base, 'nostat', 'y.txt'), 'y');
  // 읽기 권한이 없는 폴더(readdir 실패), 실행 권한이 없는 폴더(이름은 보이나 stat 실패 — 도중에 사라진 파일과 같은 길)
  chmodSync(join(base, 'closed'), 0o000);
  chmodSync(join(base, 'nostat'), 0o600);
  try {
    const names = listExperimentFiles(p.root, DIR).map((x) => x.name);
    expect(names).toContain('result.csv');
  } finally {
    chmodSync(join(base, 'closed'), 0o755);
    chmodSync(join(base, 'nostat'), 0o755);
  }
});

test('종류와 내용 형식', () => {
  expect(fileKind('a.jpg')).toBe('image');
  expect(fileKind('a.jpeg')).toBe('image');
  expect(fileKind('a.csv')).toBe('csv');
  expect(fileKind('a.parquet')).toBe('other');
  expect(fileKind('train.LOG')).toBe('text');
  expect(fileKind('stdout')).toBe('text');
  expect(contentTypeOf('a.svg')).toBe('image/svg+xml');
  expect(contentTypeOf('a.bin')).toBe('application/octet-stream');
});

test('파일 내려주기: 폴더 안의 있는 파일만, 밖(.., 절대 경로, 밖을 가리키는 링크)은 거부', () => {
  const p = f.project();
  mkdirSync(join(p.root, DIR), { recursive: true });
  writeFileSync(join(p.root, DIR, 'a.csv'), '1');
  const outside = f.tempDir('ra-out-');
  writeFileSync(join(outside, 'secret.txt'), 's');
  symlinkSync(join(outside, 'secret.txt'), join(p.root, DIR, 'link.txt'));
  expect(projectFile(p.root, `${DIR}/a.csv`)).toBe(join(p.root, DIR, 'a.csv'));
  expect(() => projectFile(p.root, '../secret.txt')).toThrow('폴더 밖');
  expect(() => projectFile(p.root, `${DIR}/../../../x`)).toThrow('폴더 밖');
  expect(() => projectFile(p.root, join(outside, 'secret.txt'))).toThrow('상대 경로');
  expect(() => projectFile(p.root, 'C:\\Windows\\x')).toThrow('상대 경로');
  expect(() => projectFile(p.root, `${DIR}/link.txt`)).toThrow('폴더 밖');
  expect(() => projectFile(p.root, `${DIR}/none.csv`)).toThrow('파일이 없습니다');
  expect(() => projectFile(p.root, DIR)).toThrow('파일이 없습니다');
});

test('CSV 미리보기는 앞 50행, 따옴표 칸과 CRLF 를 안다', () => {
  const p = f.project();
  const rows = ['step,loss,"note, quoted"', ...Array.from({ length: 80 }, (_, i) => `${i},${(1 / (i + 1)).toFixed(3)},"say ""hi"""`)];
  const file = join(p.root, 'r.csv');
  writeFileSync(file, `\uFEFF${rows.join('\r\n')}\r\n`);
  const preview = csvPreview(file);
  expect(preview.rows.length).toBe(50);
  expect(preview.truncated).toBe(true);
  expect(preview.rows[0]).toEqual(['step', 'loss', 'note, quoted']);
  expect(preview.rows[1]).toEqual(['0', '1.000', 'say "hi"']);
  writeFileSync(file, 'a,b\n1,2');
  expect(csvPreview(file)).toEqual({
    rows: [
      ['a', 'b'],
      ['1', '2'],
    ],
    truncated: false,
  });
  expect(parseCsv('x\n"multi\nline",2\n', 10)).toEqual([['x'], ['multi\nline', '2']]);
});

test('글 미리보기: 작으면 전체, 크면 로그는 끝, 그 밖은 앞을 줄 단위로. 바이너리는 싣지 않는다', () => {
  const p = f.project();
  const write = (name: string, body: string | Uint8Array) => {
    writeFileSync(join(p.root, name), body);
    return join(p.root, name);
  };
  expect(textPreview(write('a.yaml', 'lr: 0.1\n'))).toEqual({ text: 'lr: 0.1\n', size: 8, part: 'all' });
  expect(textPreview(write('empty.txt', ''))).toEqual({ text: '', size: 0, part: 'all' });
  // 한글 한 줄 10바이트. 자른 자리의 반쪽 글자가 남지 않는다
  const lines = Array.from({ length: 10 }, (_, i) => `${i} 가나`).join('\n');
  expect(textPreview(write('t.log', lines), 25)).toMatchObject({ text: '8 가나\n9 가나', part: 'tail' });
  expect(textPreview(write('t.md', lines), 25)).toMatchObject({ text: '0 가나\n1 가나\n', part: 'head' });
  expect(textPreview(write('model', new Uint8Array([1, 0, 2]))).text).toBeNull();
});

test('CSV 그래프: 이어지는 값만 선으로, 묶음 열이 있으면 묶음마다 선 하나', () => {
  const rows = (text: string) => parseCsv(text, 1000);
  expect(chartOf(rows('epoch,loss,acc\n1,0.9,0.1\n2,0.5,\n3,0.3,0.8\n'))).toEqual({
    x: 'epoch',
    lines: [
      {
        group: '전체',
        metric: 'loss',
        points: [
          [1, 0.9],
          [2, 0.5],
          [3, 0.3],
        ],
      },
      {
        group: '전체',
        metric: 'acc',
        points: [
          [1, 0.1],
          [3, 0.8],
        ],
      },
    ],
  });
  const grouped = chartOf(rows('model,step,loss\na,1,3\na,2,2\nb,1,5\nb,2,4\n'));
  expect([grouped.x, grouped.lines.map((l) => l.group)]).toEqual(['step', ['a', 'b']]);
  // 가로축 열이 없으면 행 번호
  expect(chartOf(rows('loss\n3\n1\n2\n'))).toMatchObject({
    x: null,
    lines: [
      {
        points: [
          [1, 3],
          [2, 1],
          [3, 2],
        ],
      },
    ],
  });
  // 모델 비교표, 글만 있는 표, 행이 적은 표는 그리지 않는다
  for (const text of ['model,acc\na,1\nb,2\nc,3\n', 'a,b\nx,y\nz,w\nq,e\n', 'epoch,loss\n1,2\n', '']) {
    expect(chartOf(rows(text)).lines).toEqual([]);
  }
});

test('CSV 그래프: 긴 파일은 점을 솎되 끝과 튀는 값은 남긴다', () => {
  const p = f.project();
  const file = join(p.root, 'long.csv');
  writeFileSync(file, `step,loss\n${Array.from({ length: 5000 }, (_, i) => `${i},${i === 2500 ? 99 : 1}`).join('\n')}\n`);
  const { lines, truncated } = csvChart(file);
  const points = lines[0]!.points;
  expect(truncated).toBe(false);
  expect(points.length).toBeLessThanOrEqual(CHART_POINTS);
  expect([points[0]![0], points.at(-1)![0]]).toEqual([0, 4999]);
  expect(points).toContainEqual([2500, 99]);
});
