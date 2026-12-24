import { log } from '@forgestead/agent-core/log.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

/**
 * 이 PC 의 폴더 선택 창(Finder, 파일 탐색기)을 띄워 고른 폴더의 경로를 받는다.
 *
 * 브라우저의 폴더 고르기(`showDirectoryPicker`, `<input webkitdirectory>`)는 절대 경로를 주지 않는다. 서버가 화면과 같은 PC 에서
 * 돌므로 서버가 OS 의 창을 띄운다. 시작 폴더는 인자나 환경변수로만 넘긴다(스크립트 글에 끼워 넣지 않는다).
 */
const TITLE = '연구 폴더 선택';
export const PICKER_UNAVAILABLE = '이 PC에서 폴더 선택 창을 열 수 없습니다. 폴더 경로를 직접 입력해 주세요.';

/** 시작 폴더를 넘기는 환경변수(Windows). */
const START_ENV = 'FOLDER_PICKER_START';

/** macOS: 취소(-128)는 빈 출력으로 끝낸다. `activate` 가 없으면 창이 브라우저 뒤에 뜬다. */
const MAC_SCRIPT = `on run argv
  activate
  try
    if (count of argv) > 0 then
      set chosen to choose folder with prompt "${TITLE}" default location (POSIX file (item 1 of argv) as alias)
    else
      set chosen to choose folder with prompt "${TITLE}"
    end if
    return POSIX path of chosen
  on error number -128
    return ""
  end try
end run`;

/** Windows: 맨 위에 놓은 보이지 않는 창을 주인으로 삼아야 선택 창이 브라우저 뒤에 숨지 않는다. */
const WINDOWS_SCRIPT = `$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = '${TITLE}'
if ($env:${START_ENV}) { $dialog.SelectedPath = $env:${START_ENV} }
if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }`;

export interface PickerCommand {
  readonly cmd: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  /** 「취소」를 뜻하는 종료 코드(0 이고 출력이 비어도 취소다). */
  readonly cancelCode: number | null;
}

/** 이 OS 에서 창을 띄우는 명령. 띄울 도구가 없으면 null. */
export function pickerCommand(
  platform: NodeJS.Platform,
  start: string | null,
  which: (name: string) => string | null,
): PickerCommand | null {
  if (platform === 'darwin') {
    return { cmd: ['/usr/bin/osascript', '-e', MAC_SCRIPT, ...(start === null ? [] : [start])], env: {}, cancelCode: null };
  }
  if (platform === 'win32') {
    // 스크립트의 따옴표와 한글이 명령줄에서 깨지지 않게 UTF-16LE base64 로 넘긴다
    const encoded = Buffer.from(WINDOWS_SCRIPT, 'utf16le').toString('base64');
    return {
      cmd: ['powershell.exe', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      env: start === null ? {} : { [START_ENV]: start },
      cancelCode: null,
    };
  }
  const zenity = which('zenity');
  if (zenity !== null) {
    const from = start === null ? [] : [`--filename=${start.endsWith('/') ? start : `${start}/`}`];
    return { cmd: [zenity, '--file-selection', '--directory', `--title=${TITLE}`, ...from], env: {}, cancelCode: 1 };
  }
  const kdialog = which('kdialog');
  if (kdialog !== null) {
    return { cmd: [kdialog, '--title', TITLE, '--getexistingdirectory', ...(start === null ? [] : [start])], env: {}, cancelCode: 1 };
  }
  return null;
}

/** 폴더 선택 창 하나. 취소하거나 닫았으면 null. */
export type PickFolder = (start: string | null, signal: AbortSignal) => Promise<string | null>;

/**
 * 창은 한 번에 하나만 띄운다. 새로 부르면 앞의 창을 닫는다(창을 다른 창 뒤에서 잃어버렸을 때 다시 누르면 앞에 뜬다).
 * 부른 화면이 떠나도(`signal`) 닫는다.
 */
export function folderPicker(command: (start: string | null) => PickerCommand | null = localCommand): PickFolder {
  let current: Bun.Subprocess | null = null;
  return async (start, signal) => {
    const picker = command(start);
    if (picker === null) {
      throw new InputError(PICKER_UNAVAILABLE);
    }
    if (signal.aborted) {
      return null;
    }
    current?.kill();
    let child: Bun.Subprocess<'ignore', 'pipe', 'pipe'>;
    try {
      child = Bun.spawn([...picker.cmd], {
        env: { ...cleanEnv(), ...picker.env },
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      });
    } catch (e) {
      log.warn(`폴더 선택 창을 띄우지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
      throw new InputError(PICKER_UNAVAILABLE);
    }
    current = child;
    let closed = false;
    const close = (): void => {
      closed = true;
      child.kill();
    };
    signal.addEventListener('abort', close, { once: true });
    try {
      const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      if (closed || current !== child) {
        return null;
      }
      // 이름 끝의 공백은 폴더 이름일 수 있다. 줄바꿈만 뗀다
      const path = out.replace(/\r?\n$/, '');
      if (code === 0) {
        return path === '' ? null : path;
      }
      if (code === picker.cancelCode && path === '' && !/cannot open display|could not connect to display/i.test(err)) {
        return null;
      }
      log.warn(`폴더 선택 창이 오류로 끝났습니다(코드 ${code}): ${err.trim().slice(0, 300)}`);
      throw new InputError(PICKER_UNAVAILABLE);
    } finally {
      signal.removeEventListener('abort', close);
      if (current === child) {
        current = null;
      }
    }
  };
}

function localCommand(start: string | null): PickerCommand | null {
  // 화면이 없는 Linux(서버, SSH)에서는 도구가 있어도 창이 뜨지 않는다
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    return null;
  }
  return pickerCommand(process.platform, start, (name) => Bun.which(name));
}
