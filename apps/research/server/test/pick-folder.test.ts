import { realpathSync } from 'node:fs';
import { dirname } from 'node:path';

import { afterEach, expect, test } from 'bun:test';

import type { PickedFolderView } from '../src/api/views.ts';
import { folderPicker, PICKER_UNAVAILABLE, type PickerCommand, pickerCommand } from '../src/project/pick-folder.ts';
import { BASE, type HttpRig, httpRig } from './support/http.ts';

const live = () => new AbortController().signal;
/** 창 대신 도는 Bun 스크립트. */
const script = (code: string, cancelCode: number | null = null): PickerCommand => ({
  cmd: [process.execPath, '--no-env-file', '-e', code],
  env: {},
  cancelCode,
});

test('명령: 시작 폴더는 스크립트 글이 아니라 인자나 환경변수로 넘긴다', () => {
  const start = '/연구/a"b';
  const mac = pickerCommand('darwin', start, () => null);
  expect(mac?.cmd.at(-1)).toBe(start);
  expect(mac?.cmd[2]).not.toContain(start);
  expect(pickerCommand('darwin', null, () => null)?.cmd).toHaveLength(3);

  const win = pickerCommand('win32', start, () => null);
  expect(Object.values(win?.env ?? {})).toEqual([start]);
  expect(Buffer.from(win?.cmd.at(-1) ?? '', 'base64').toString('utf16le')).toContain('FolderBrowserDialog');

  expect(pickerCommand('linux', '/연구', (n) => (n === 'zenity' ? '/usr/bin/zenity' : null))?.cmd).toContain('--filename=/연구/');
  expect(pickerCommand('linux', '/연구', (n) => (n === 'kdialog' ? '/usr/bin/kdialog' : null))?.cmd.at(-1)).toBe('/연구');
  expect(pickerCommand('linux', null, () => null)).toBeNull();
});

test('고른 경로는 끝의 줄바꿈만 떼고, 빈 출력과 취소 코드는 null, 오류와 없는 도구는 안내', async () => {
  const run = (c: PickerCommand | null) => folderPicker(() => c)(null, live());
  expect(await run(script(`console.log('/연구/졸업 논문 ')`))).toBe('/연구/졸업 논문 ');
  expect(await run(script('process.exit(0)'))).toBeNull();
  expect(await run(script('process.exit(1)', 1))).toBeNull();
  for (const broken of [
    script('process.exit(1)'),
    script(`console.error('cannot open display: '); process.exit(1)`, 1),
    { cmd: ['/없는/도구'], env: {}, cancelCode: null },
    null,
  ]) {
    await expect(run(broken)).rejects.toThrow(PICKER_UNAVAILABLE);
  }
});

test('화면이 떠나거나 다시 부르면 앞의 창을 닫는다', async () => {
  const wait = script('setInterval(() => {}, 1000)');
  const leaving = new AbortController();
  const left = folderPicker(() => wait)(null, leaving.signal);
  leaving.abort();
  expect(await left).toBeNull();

  const commands = [wait, script(`console.log('/둘째')`)];
  const pick = folderPicker(() => commands.shift() ?? null);
  const first = pick(null, live());
  expect(await pick(null, live())).toBe('/둘째');
  expect(await first).toBeNull();
});

let rig: HttpRig | null = null;
afterEach(async () => {
  await rig?.close();
  rig = null;
});

test('API: 화면에서만 띄우고, 고른 폴더와 등록할 수 없는 이유를 준다', async () => {
  const starts: (string | null)[] = [];
  let chosen: string | null = null;
  const r = httpRig({
    pickFolder: async (start) => {
      starts.push(start);
      return chosen;
    },
  });
  rig = r;
  const pick = async () =>
    (await (await r.call('POST', '/api/projects/pick-folder', undefined, { origin: BASE })).json()) as PickedFolderView;

  expect((await r.call('POST', '/api/projects/pick-folder')).status).toBe(403);
  expect(starts).toEqual([]);

  expect(await pick()).toEqual({ path: null, problem: null });
  chosen = r.folder();
  expect(await pick()).toEqual({ path: chosen, problem: null });
  expect(await r.json<unknown[]>('GET', '/api/projects')).toEqual([]);

  await r.json('POST', '/api/projects', { path: chosen }, 201);
  expect((await pick()).problem).toContain('이미 등록');
  expect(starts).toEqual([null, null, dirname(realpathSync(chosen))]);
});
