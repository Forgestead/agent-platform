import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { isWindows } from '@forgestead/agent-core/platform/os.ts';

import type { MachineState } from '../api/harness.ts';

/** 실험을 돌릴 PC 의 상태를 잰다. 이 PC 와 SSH 로 닿는 서버에 같은 POSIX 스크립트를 돌린다. */

export const SSH = ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4'];
/** SSH 접속을 포함한 상한. */
const PROBE_TIMEOUT_MS = 25_000;
const TOP_MARK = '---top';
const TOOLS = ['git', 'tar', 'python3', 'docker'];

/** CPU 사용량은 1초 사이의 값을 쓴다(`top` 의 첫 표본은 켠 뒤 평균이라 버린다). */
export const PROBE_SCRIPT = `export LC_ALL=C
echo "os=$(uname -sr)"
echo "arch=$(uname -m)"
for t in ${TOOLS.join(' ')}; do command -v $t >/dev/null 2>&1 && echo "tool=$t"; done
if [ "$(uname)" = Darwin ]; then
echo "cpu=$(sysctl -n machdep.cpu.brand_string)"
echo "cores=$(sysctl -n hw.ncpu)"
echo "memory=$(($(sysctl -n hw.memsize) / 1048576))"
echo "free=$(memory_pressure -Q 2>/dev/null | sed -n 's/.*free percentage: *\\([0-9]*\\)%.*/\\1/p')"
case "$(pmset -g batt 2>/dev/null | head -1)" in *Battery*) echo "power=battery";; *AC*) echo "power=ac";; esac
echo "${TOP_MARK}"
top -l 2 -s 1 -n 8 -o cpu -stats cpu,command
else
echo "cpu=$(sed -n 's/^model name[^:]*: *//p' /proc/cpuinfo 2>/dev/null | head -1)"
echo "cores=$(nproc 2>/dev/null)"
awk '/^MemTotal/{t=$2}/^MemAvailable/{a=$2}END{if(t){printf "memory=%d\\nfree=%d\\n",t/1024,a*100/t}}' /proc/meminfo 2>/dev/null
for s in /sys/class/power_supply/*; do [ "$(cat "$s/type" 2>/dev/null)" = Mains ] && { [ "$(cat "$s/online")" = 1 ] && echo "power=ac" || echo "power=battery"; }; done
echo "${TOP_MARK}"
top -b -n 2 -d 1 -w 200 2>/dev/null | head -400
fi
exit 0`;

/** 우리가 재느라 띄운 것과 커널의 일은 방해로 보지 않는다. */
const IGNORED = /^(top|ps|sh|sshd.*|ssh|kernel_task|kworker.*|launchd|init|systemd)$/i;
const TOP_MIN = 20;

/** 스크립트의 출력을 읽는다. 모르는 칸은 null. */
export function parseProbe(text: string): MachineState {
  const [head = '', top = ''] = text.split(`${TOP_MARK}\n`);
  const values = new Map<string, string>();
  const tools: string[] = [];
  for (const line of head.split('\n')) {
    const at = line.indexOf('=');
    const [key, value] = [line.slice(0, at), line.slice(at + 1).trim()];
    if (at < 0 || value === '') {
      continue;
    }
    if (key === 'tool') {
      tools.push(value);
    } else {
      values.set(key, value);
    }
  }
  const number = (key: string) => {
    const n = Number(values.get(key));
    return values.has(key) && Number.isFinite(n) ? n : null;
  };
  const power = values.get('power');
  return {
    os: [values.get('os'), values.get('arch')].filter((v) => v !== undefined).join(' '),
    cpu: values.get('cpu') ?? null,
    cores: number('cores'),
    memoryMb: number('memory'),
    freePercent: number('free'),
    cpuPercent: cpuPercent(top),
    power: power === 'ac' || power === 'battery' ? power : null,
    tools,
    top: topProcesses(top),
  };
}

function cpuPercent(top: string): number | null {
  const idle = [...top.matchAll(/([\d.]+)%?\s*id(?:le)?\b/g)].at(-1)?.[1];
  return idle === undefined ? null : Math.round((100 - Number(idle)) * 10) / 10;
}

/** 마지막 표본에서 코어 하나의 20% 넘게 쓰는 프로그램. 같은 이름은 더한다. */
function topProcesses(top: string): { name: string; cpu: number }[] {
  const lines = top.split('\n');
  const header = lines.findLastIndex((l) => l.includes('%CPU') && l.includes('COMMAND'));
  if (header < 0) {
    return [];
  }
  const columns = (lines[header] ?? '').trim().split(/\s+/);
  const cpuAt = columns.indexOf('%CPU');
  const nameAt = columns.indexOf('COMMAND');
  const sums = new Map<string, number>();
  for (const line of lines.slice(header + 1)) {
    const cells = line.trim().split(/\s+/);
    const cpu = Number(cells[cpuAt]);
    const name = cells.slice(nameAt).join(' ').replace(/\+$/, '');
    if (name !== '' && Number.isFinite(cpu) && !IGNORED.test(name)) {
      sums.set(name, (sums.get(name) ?? 0) + cpu);
    }
  }
  return [...sums]
    .map(([name, cpu]) => ({ name, cpu: Math.round(cpu) }))
    .filter((p) => p.cpu >= TOP_MIN)
    .sort((a, b) => b.cpu - a.cpu)
    .slice(0, 5);
}

/** `host` 가 null 이면 이 PC. 재지 못했으면(연결 안 됨, Windows) null. */
export type Probe = (host: string | null) => Promise<MachineState | null>;

export const probeMachine: Probe = async (host) => {
  const out = await runScript(host, PROBE_SCRIPT, PROBE_TIMEOUT_MS);
  return out === null || out.code !== 0 ? null : parseProbe(out.text);
};

export interface ScriptResult {
  readonly code: number;
  readonly text: string;
  readonly error: string;
}

/** 이 PC 나 서버에서 `sh` 스크립트를 돌린다. 띄우지 못하면 null. */
export async function runScript(host: string | null, script: string, timeoutMs: number): Promise<ScriptResult | null> {
  if (host === null && isWindows()) {
    return null;
  }
  try {
    // 스크립트는 표준 입력으로 준다: 서버의 로그인 셸(fish 등)이 해석하지 않는다
    const child = Bun.spawn(host === null ? ['sh', '-s'] : [...SSH, host, 'sh -s'], {
      env: cleanEnv(),
      stdin: new TextEncoder().encode(`${script}\n`),
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: timeoutMs,
    });
    const [text, error, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { code, text, error: error.trim() };
  } catch {
    return null;
  }
}

/** 실험 전에 정해 둔 「조용함」의 선. 결과를 본 뒤에 바꾸지 않는다. */
export const QUIET = { cpuPercent: 25, freePercent: 10 } as const;

/** 측정을 시작하면 안 되는 까닭(없으면 빈 목록). 재지 못한 칸은 까닭으로 삼지 않는다. */
export function noisyReasons(m: MachineState): string[] {
  const out: string[] = [];
  if (m.cpuPercent !== null && m.cpuPercent > QUIET.cpuPercent) {
    const names = m.top.map((p) => p.name).slice(0, 3);
    out.push(
      names.length === 0
        ? `CPU를 ${Math.round(m.cpuPercent)}% 쓰고 있습니다.`
        : `CPU를 ${Math.round(m.cpuPercent)}% 쓰고 있습니다. 측정하는 동안 종료해 주세요: ${names.join(', ')}.`,
    );
  }
  if (m.freePercent !== null && m.freePercent < QUIET.freePercent) {
    out.push(`남은 메모리가 ${m.freePercent}%입니다.`);
  }
  if (m.power === 'battery') {
    out.push('배터리로 동작하고 있습니다. 전원을 연결해 주세요.');
  }
  return out;
}

/** 실험의 일부일 수 없는데 측정을 흔드는 프로그램. 실험 프로그램 자신과 헷갈리지 않게 이름을 미리 정해 둔다. */
const DISTURBERS =
  /chrome|safari|firefox|edge|slack|zoom|teams|discord|kakaotalk|spotify|xcode|idea|webstorm|code helper|cursor|mds_stores|mdworker|backupd|softwareupdate|photoanalysisd|dropbox|onedrive|steam|obs/i;

/** 측정 도중 표본 하나에서 찾은 방해. */
export function disturbances(m: MachineState): string[] {
  return [
    ...m.top.filter((p) => DISTURBERS.test(p.name)).map((p) => `${p.name}이(가) CPU를 ${p.cpu}% 썼습니다.`),
    ...(m.power === 'battery' ? ['배터리로 동작했습니다.'] : []),
  ];
}
