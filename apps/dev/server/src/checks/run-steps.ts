import { readFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';

import { type FailureLine, failureLines, newFailures } from './failures.ts';
import { checkMappers } from './mapper-check.ts';
import { venvBin } from './python.ts';
import { type CommandOptions, type CommandOutcome, outcomeText, runCheckCommand } from './run-command.ts';
import { type CheckStep, stepName } from './step.ts';

/** 검사 단계를 돌리고, 실패하면 수정 전 코드에서도 같은 실패인지 가린다. */

/** `skip` = 돌지 못했거나, 수정 전에도 같은 실패라 판단할 수 없다. */
export type StepStatus = 'ok' | 'fail' | 'skip';

export interface StepResult {
  readonly name: string;
  readonly status: StepStatus;
  readonly output: string;
  readonly elapsedMs: number;
}

export interface RunStepsOptions {
  readonly root: string;
  readonly steps: readonly CheckStep[];
  readonly timeoutMs: number;
  readonly aborted: () => boolean;
  /** 단계를 시작할 때(`before` = 수정 전 코드에서 다시 돌리는 중). */
  readonly onStart?: (name: string, before: boolean) => void;
  /** 견줄 수정 전 코드. 없으면 실패를 그대로 실패로 적는다. */
  readonly compare?: Comparison;
  readonly run?: (cmd: readonly string[], o: CommandOptions) => Promise<CommandOutcome>;
}

export interface Comparison {
  /** `root` 의 파일을 수정 전 코드나 수정한 코드로 바꾼다(받아 둔 의존성은 남긴다). */
  use(which: 'before' | 'after'): Promise<void>;
  readonly memory: GateMemory;
}

/** 같은 폴더에서 다시 돌릴 때 이어 쓰는 것: 마지막으로 설치한 의존성, 수정 전 코드의 결과. */
export class GateMemory {
  readonly installed = new Map<string, string>();
  readonly before = new Map<string, Outcome>();
}

export interface Outcome {
  readonly end: CommandOutcome['end'];
  readonly ok: boolean;
  readonly text: string;
  readonly failures: readonly FailureLine[];
  readonly elapsedMs: number;
}

/** 도구가 색과 watch 를 쓰지 않게. */
const ENV: Readonly<Record<string, string>> = { CI: 'true', NO_COLOR: '1', FORCE_COLOR: '0' };

/** 새 실패로 보여 주는 줄 수. */
const NEW_SHOWN = 40;

/** 수정 전 코드에서도 난 실패의 첫 줄. 리뷰어 지침이 이 글을 가리킨다. */
export const SAME_BEFORE = '수정 전 코드에서도 같은 실패입니다(새 실패 없음)';

const CANNOT_RUN = '실행하지 못함';

export async function runSteps(o: RunStepsOptions): Promise<StepResult[]> {
  const memory = o.compare?.memory ?? new GateMemory();
  const installs = new Map(o.steps.filter((s) => s.kind === 'install').map((s) => [s.id, s]));
  const checks = o.steps.filter((s) => s.kind !== 'install');
  const results = new Map<string, StepResult>();
  const failed: { readonly step: CheckStep; readonly after: Outcome }[] = [];
  const put = (s: CheckStep, status: StepStatus, output: string, elapsedMs: number): void => {
    results.set(s.id, { name: stepName(s), status, output, elapsedMs });
  };

  // 1) 수정한 코드
  await o.compare?.use('after');
  /** 이번에 끝낸 설치와 그 결과. */
  const ready = new Map<string, Outcome>();
  const prepare = async (s: CheckStep, before: boolean): Promise<Outcome | null> => {
    for (const id of s.needs) {
      const step = installs.get(id)!;
      let r = ready.get(id);
      if (r === undefined) {
        r = await install(o, step, memory, before);
        ready.set(id, r);
      }
      if (!r.ok) {
        return r;
      }
    }
    return null;
  };
  for (const s of checks) {
    if (o.aborted()) {
      break;
    }
    const blocked = await prepare(s, false);
    for (const id of s.needs) {
      const r = ready.get(id);
      if (r !== undefined && !results.has(id) && !failed.some((f) => f.step.id === id)) {
        if (r.ok || r.end === 'unavailable') {
          put(installs.get(id)!, r.ok ? 'ok' : 'skip', r.text, r.elapsedMs);
        } else {
          failed.push({ step: installs.get(id)!, after: r });
        }
      }
    }
    if (o.aborted()) {
      break;
    }
    if (blocked !== null) {
      put(s, 'skip', `${CANNOT_RUN}: 의존성을 설치하지 못했습니다`, 0);
      continue;
    }
    const r = await runStep(o, s, false);
    if (r.ok || r.end === 'unavailable') {
      put(s, r.ok ? 'ok' : 'skip', r.text, r.elapsedMs);
    } else {
      failed.push({ step: s, after: r });
    }
    if (s.rewrites) {
      await o.compare?.use('after'); // 고쳐 쓴 파일을 되돌린다
    }
  }

  // 2) 실패한 것만 수정 전 코드에서 다시 돌려 견준다
  if (o.compare === undefined || failed.length === 0 || o.aborted()) {
    for (const f of failed) {
      put(f.step, 'fail', f.after.text, f.after.elapsedMs);
    }
    return inOrder(o.steps, results);
  }
  if (failed.some((f) => !memory.before.has(f.step.id))) {
    await o.compare.use('before');
    ready.clear();
    for (const { step } of failed) {
      if (memory.before.has(step.id) || o.aborted()) {
        continue;
      }
      const blocked = step.kind === 'install' ? null : await prepare(step, true);
      const r = step.kind === 'install' ? await install(o, step, memory, true) : (blocked ?? (await runStep(o, step, true)));
      if (step.kind === 'install') {
        ready.set(step.id, r);
      }
      if (step.rewrites) {
        await o.compare.use('before');
      }
      // 수정 전 코드에서만 설치가 안 되면 견줄 것이 없다 — 실패를 그대로 실패로 둔다
      if (blocked === null && !o.aborted()) {
        memory.before.set(step.id, r);
      }
    }
  }
  for (const { step, after } of failed) {
    const [status, text] = judge(memory.before.get(step.id), after);
    put(step, status, text, after.elapsedMs);
  }
  return inOrder(o.steps, results);
}

/** 지금 놓인 코드에서 단계 하나를 돌린다(먼저 할 설치까지). 설치하지 못하면 null. */
export async function runOne(o: RunStepsOptions, step: CheckStep): Promise<Outcome | null> {
  const memory = o.compare?.memory ?? new GateMemory();
  for (const id of step.needs) {
    if (
      !(
        await install(
          o,
          o.steps.find((s) => s.id === id)!,
          memory,
          true,
        )
      ).ok
    ) {
      return null;
    }
  }
  return runStep(o, step, true);
}

/** 수정 전 결과와 견준 판정과 보고 글. */
export function judge(before: Outcome | undefined, after: Outcome): [StepStatus, string] {
  if (before === undefined || before.ok) {
    return ['fail', after.text];
  }
  if (before.end !== 'exit') {
    return ['skip', `${CANNOT_RUN}: 수정 전 코드에서도 끝나지 않아 비교할 수 없습니다(${before.text})`];
  }
  if (after.end !== 'exit') {
    return ['fail', `${after.text} — 수정 전 코드에서는 끝까지 돌았습니다`];
  }
  const added = newFailures(before.failures, after.failures);
  if (added.length === 0) {
    return ['skip', `${SAME_BEFORE}\n${after.text}`];
  }
  const more = added.length > NEW_SHOWN ? `\n… (${added.length - NEW_SHOWN}개 더)` : '';
  const list = added
    .slice(0, NEW_SHOWN)
    .map((f) => f.text)
    .join('\n');
  return ['fail', `새 실패 ${added.length}개(수정 전에도 있던 실패는 뺐습니다)\n${list}${more}`];
}

function inOrder(steps: readonly CheckStep[], results: ReadonlyMap<string, StepResult>): StepResult[] {
  return steps.flatMap((s) => results.get(s.id) ?? []);
}

async function install(o: RunStepsOptions, step: CheckStep, memory: GateMemory, before: boolean): Promise<Outcome> {
  const key = await fingerprint(o.root, step);
  if (memory.installed.get(step.id) === key) {
    return { end: 'exit', ok: true, text: '같은 잠금 파일이라 받아 둔 것을 씁니다', failures: [], elapsedMs: 0 };
  }
  memory.installed.delete(step.id); // 실패하면 반쯤 바뀐 채 남는다
  const r = await runStep(o, step, before);
  if (r.ok) {
    memory.installed.set(step.id, key);
  }
  return r;
}

async function fingerprint(root: string, step: CheckStep): Promise<string> {
  const hash = new Bun.CryptoHasher('sha256');
  for (const f of step.inputs) {
    hash.update(`${f}\0`);
    hash.update(await readFile(join(root, f)).catch(() => ''));
    hash.update('\0');
  }
  return hash.digest('hex');
}

/** 폴더 안에 Python 가상 환경이 있으면 켠 것처럼 PATH 앞에 놓는다(`python`, `pytest` 가 받아 둔 의존성으로 돈다). */
async function inVenv(cwd: string): Promise<Record<string, string>> {
  const bin = await venvBin(cwd);
  if (bin === null) {
    return {};
  }
  // Windows 는 이름이 `Path` 일 수 있다. 두 이름이 함께 가면 어느 것이 쓰일지 모른다
  const name = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  return { [name]: `${bin}${delimiter}${process.env[name] ?? ''}`, VIRTUAL_ENV: dirname(bin) };
}

async function runStep(o: RunStepsOptions, step: CheckStep, before: boolean): Promise<Outcome> {
  o.onStart?.(stepName(step), before);
  if (step.command === null) {
    const t0 = Date.now();
    const problems = await checkMappers(o.root);
    return {
      end: 'exit',
      ok: problems.length === 0,
      text: problems.length === 0 ? '문제 없음' : problems.join('\n'),
      failures: problems.map((p) => ({ key: p.replace(/\d+/g, '0'), text: p })),
      elapsedMs: Date.now() - t0,
    };
  }
  const cwd = join(o.root, step.dir);
  const env = { ...ENV, ...(await inVenv(cwd)), ...step.env };
  const r = await (o.run ?? runCheckCommand)(step.command, { cwd, timeoutMs: o.timeoutMs, aborted: o.aborted, env });
  const ok = r.end === 'exit' && r.code === 0;
  return {
    end: r.end,
    ok,
    text: outcomeText(r, o.timeoutMs),
    failures: ok ? [] : failureLines(r.output, o.root),
    elapsedMs: r.elapsedMs,
  };
}
