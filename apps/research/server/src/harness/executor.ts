import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { killTree } from '@forgestead/agent-core/platform/process-tree.ts';

import { runScript, SSH } from '../machine/probe.ts';

/**
 * 실험 실행 위치. 지금은 이 PC(`local`: Mac 의 Docker, minikube)에서 돌리고, 나중에 다른 PC 로 옮기면 `ssh:<호스트>:<원격 저장소
 * 경로>` 로 바꿔 끼운다. 실행은 Claude 샌드박스 밖에서 돈다(Docker 소켓, minikube 를 써야 한다). 그래서 명령은 연구 저장소의
 * 실험 프로필(`governance/experiments.json`, 사람 승인으로만 바뀐다)에서만 만든다.
 */
export interface RunSpec {
  readonly runId: number;
  /** 작업 트리(절대 경로). 로컬은 여기서 돌고, 원격은 결과를 여기로 가져온다. */
  readonly worktree: string;
  readonly branch: string;
  readonly sha: string;
  readonly command: readonly string[];
  readonly runDir: string;
  readonly logPath: string;
}

export interface RunExit {
  readonly code: number | null;
  readonly error: string | null;
}

export interface RunHandle {
  readonly done: Promise<RunExit>;
  stop(): void;
}

export interface Executor {
  /** 설정 글(`local`, `ssh:host:/path`). */
  readonly id: string;
  /** 돌리는 서버의 SSH 주소. 이 PC 면 null. */
  readonly host: string | null;
  /** 진행 원장을 작업 트리에서 바로 읽을 수 있는가(로컬). 원격은 끝난 뒤 가져온다. */
  readonly liveFiles: boolean;
  /** 실행 전에 작업 브랜치를 원격 저장소에 올려야 하는가. */
  readonly needsPush: boolean;
  start(spec: RunSpec): RunHandle;
  /** 도는 중인 원격 작업 폴더의 파일(로컬은 {@link liveFiles} 로 바로 읽는다). 못 읽으면 null. */
  read?(path: string): Promise<string | null>;
}

/** 로그 파일에 줄을 붙인다(열고 닫기를 줄마다 하지 않는다). */
class LogSink {
  readonly #fd: number;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.#fd = openSync(path, 'a');
  }

  write(chunk: Uint8Array | string): void {
    writeSync(this.#fd, typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }

  close(): void {
    closeSync(this.#fd);
  }
}

async function pump(stream: ReadableStream<Uint8Array>, sink: LogSink): Promise<void> {
  for await (const chunk of stream) {
    sink.write(chunk);
  }
}

/** 명령 하나를 띄워 출력을 로그에 쓰고 끝을 알린다. */
function spawnLogged(cmd: readonly string[], cwd: string, logPath: string, header: string): RunHandle {
  const sink = new LogSink(logPath);
  sink.write(`${header}\n`);
  let child: Bun.Subprocess<'ignore', 'pipe', 'pipe'>;
  try {
    child = Bun.spawn([...cmd], { cwd, env: cleanEnv(), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  } catch (e) {
    const error = `실행하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`;
    sink.write(`${error}\n`);
    sink.close();
    return { done: Promise.resolve({ code: null, error }), stop: () => {} };
  }
  let stopped = false;
  keepAwake(child.pid);
  const done = Promise.all([pump(child.stdout, sink), pump(child.stderr, sink), child.exited]).then(
    ([, , code]): RunExit => {
      sink.write(`\n[끝] 종료 코드 ${code}${stopped ? ' (멈춤)' : ''}\n`);
      sink.close();
      return { code, error: stopped ? '사람이 멈췄습니다.' : code === 0 ? null : `종료 코드 ${code}` };
    },
    (e: unknown): RunExit => {
      sink.close();
      return { code: null, error: e instanceof Error ? e.message : String(e) };
    },
  );
  return {
    done,
    stop: () => {
      stopped = true;
      void killTree(child.pid);
    },
  };
}

/** 그 프로세스가 도는 동안 이 PC 가 잠들지 않게 한다. 도구가 없으면 그대로 둔다. */
function keepAwake(pid: number): void {
  const cmd =
    process.platform === 'darwin'
      ? ['caffeinate', '-i', '-w', String(pid)]
      : process.platform === 'linux'
        ? ['systemd-inhibit', '--what=sleep:idle', '--why=experiment', 'tail', `--pid=${pid}`, '-f', '/dev/null']
        : null;
  if (cmd === null || Bun.which(cmd[0] ?? '') === null) {
    return;
  }
  try {
    Bun.spawn(cmd, { env: cleanEnv(), stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' }).unref();
  } catch {
    // 잠들지 않게 하지 못해도 실험은 돈다. 잠들었으면 측정 중 방해로 남는다
  }
}

export class LocalExecutor implements Executor {
  readonly id = 'local';
  readonly host = null;
  readonly liveFiles = true;
  readonly needsPush = false;

  start(spec: RunSpec): RunHandle {
    return spawnLogged(
      spec.command,
      spec.worktree,
      spec.logPath,
      `[실행 ${spec.runId}] 이 PC, ${spec.worktree}\n$ ${spec.command.join(' ')}`,
    );
  }
}

/** POSIX 셸에 넣을 글 하나를 작은따옴표로 감싼다. */
export function shellQuote(s: string): string {
  return /^[A-Za-z0-9_./=:,@-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`;
}

/** 접속 주소로 받는 꼴. `-` 로 시작하면 ssh 의 옵션으로 읽힌다. */
export const SSH_HOST = /^[A-Za-z0-9_][A-Za-z0-9_.@-]*$/;

/** 서버의 경로를 셸 글로. `~/` 는 따옴표 안에서 풀리지 않아 `$HOME` 으로 바꾼다. */
export function remotePath(dir: string): string {
  return dir.startsWith('~/') ? `"$HOME"/${shellQuote(dir.slice(2))}` : shellQuote(dir);
}

/** 그 프로세스가 낳은 것까지 모두 멈춘다. 먼저 번호를 다 모은 뒤 신호를 보낸다. */
const STOP_TREE = `tree() { for c in $(ps -A -o pid=,ppid= | awk -v p="$1" '$2==p{print $1}'); do tree "$c"; done; echo "$1"; }
root=$(cat "$pidfile" 2>/dev/null) || exit 0
pids=$(tree "$root")
kill -TERM $pids 2>/dev/null
sleep 3
kill -KILL $pids 2>/dev/null
rm -f "$pidfile"
exit 0`;

/**
 * 원격 PC 에서 돌린다. 원격에는 같은 저장소를 미리 clone 해 두고, 실행마다 작업 브랜치의 커밋으로 맞춘 뒤 돌린다. 끝나면
 * 원격 작업 폴더에서 새로 생기거나 바뀐 파일을 tar 로 가져와 작업 트리에 푼다(결과 파일이 커밋에 들어가게).
 */
export class SshExecutor implements Executor {
  readonly id: string;
  readonly liveFiles = false;
  readonly needsPush = true;
  readonly host: string;
  readonly #dir: string;

  constructor(host: string, dir: string) {
    this.host = host;
    this.#dir = dir;
    this.id = `ssh:${host}:${dir}`;
  }

  start(spec: RunSpec): RunHandle {
    const dir = remotePath(this.#dir);
    const pidfile = `/tmp/research-run-${spec.runDir.replace(/[^A-Za-z0-9]+/g, '-')}.pid`;
    const prepare = [
      `cd ${dir}`,
      'git reset -q --hard',
      'git clean -qfd',
      `git fetch -q origin ${shellQuote(spec.branch)}`,
      `git checkout -q --detach ${shellQuote(spec.sha)}`,
      `mkdir -p ${shellQuote(spec.runDir)}`,
      spec.command.map(shellQuote).join(' '),
    ].join(' && ');
    // 연결만 끊으면 실험이 서버에서 계속 돌 수 있어, 멈출 때 쓸 번호를 남긴다
    const script = [
      `echo $$ > ${pidfile}`,
      'command -v caffeinate >/dev/null 2>&1 && caffeinate -i -w $$ >/dev/null 2>&1 &',
      prepare,
      'code=$?',
      `rm -f ${pidfile}`,
      'exit $code',
    ].join('\n');
    const run = spawnLogged(
      [...SSH, this.host, `sh -c ${shellQuote(script)}`],
      spec.worktree,
      spec.logPath,
      `[실행 ${spec.runId}] 원격 ${this.host}:${this.#dir}\n$ ${spec.command.join(' ')}`,
    );
    const fetchBack = `cd ${dir} && git ls-files -z -o -m --exclude-standard | xargs -0 tar cf -`;
    const stopRemote = () => runScript(this.host, `pidfile=${pidfile}\n${STOP_TREE}`, 30_000);
    let stopping: Promise<unknown> | null = null;
    const done = run.done.then(async (exit) => {
      await stopping;
      if (exit.code === 255) {
        // ssh 자신의 실패다. 연결이 끊긴 채 서버에서 계속 돌지 않게 한 번 더 멈춘다
        const reached = await stopRemote();
        return {
          code: exit.code,
          error:
            reached?.code === 0
              ? '서버와 연결이 끊겨 실험을 멈췄습니다.'
              : '서버와 연결이 끊겼습니다. 서버에서 실험이 계속 돌고 있을 수 있습니다.',
        };
      }
      const ssh = Bun.spawn([...SSH, this.host, `sh -c ${shellQuote(fetchBack)}`], { env: cleanEnv(), stdout: 'pipe', stderr: 'ignore' });
      const untar = Bun.spawn(['tar', 'xf', '-', '-C', spec.worktree], { env: cleanEnv(), stdin: ssh.stdout, stderr: 'pipe' });
      const [, code] = await Promise.all([ssh.exited, untar.exited]);
      if (code !== 0 && exit.error === null) {
        return { code: exit.code, error: '원격 결과 파일을 가져오지 못했습니다.' };
      }
      return exit;
    });
    return {
      done,
      stop: () => {
        stopping = stopRemote();
        run.stop();
      },
    };
  }

  async read(path: string): Promise<string | null> {
    const out = await runScript(this.host, `cat ${remotePath(this.#dir)}/${shellQuote(path)}`, 20_000);
    return out?.code === 0 ? out.text : null;
  }
}

/** 설정 글에서 실행 위치를 만든다. 모르는 꼴이면 던진다. */
export function executorFrom(setting: string): Executor {
  if (setting === 'local') {
    return new LocalExecutor();
  }
  const m = /^ssh:([A-Za-z0-9_][A-Za-z0-9_.@-]*):(\/.+|~\/.+)$/.exec(setting);
  if (m === null) {
    throw new Error(`실행 위치 설정을 읽지 못했습니다: "${setting}". local 이나 ssh:<호스트>:<원격 저장소 경로> 로 적어 주세요.`);
  }
  return new SshExecutor(m[1] ?? '', m[2] ?? '');
}
