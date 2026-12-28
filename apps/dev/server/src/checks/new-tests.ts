import { dirOf } from './files.ts';
import { type Outcome, runOne, type RunStepsOptions, type StepResult } from './run-steps.ts';
import { type CheckStep, stepName } from './step.ts';

/**
 * 이번에 쓰거나 고친 시험이 수정 전 코드에서 실패하는지 본다. 거기서도 통과하는 시험은 이번 수정을 확인하지 못한다.
 *
 * 수정한 코드에서 통과한 시험 명령만 다시 돌린다. 시험 파일만 이번 것으로 놓으므로 새 메서드를 부르는 시험은 컴파일부터 실패한다 — 그것도 실패로 본다.
 */

/** 수정 전 코드에서도 통과했을 때의 첫 줄. 리뷰어 지침이 이 글을 가리킨다. */
export const PASSES_BEFORE = '이번에 쓰거나 고친 시험이 수정 전 코드에서도 통과합니다';

const TEST_FILE: readonly RegExp[] = [
  /(^|\/)(src\/(test|integrationTest)|tests?|__tests__|spec|testdata)\//,
  /(^|\/)[^/]+[.-](test|spec)\.[cm]?[jt]sx?$|(^|\/)tests?\.[cm]?[jt]sx?$/,
  /(Test|Tests|IT|Spec)\.(java|kt|groovy|scala)$/,
  /(^|\/)(test_[^/]*|[^/]*_test|tests|conftest)\.py$/,
  /_test\.(go|exs|dart)$|_(test|spec)\.rb$|Tests?\.(php|swift)$/,
  // .NET 은 시험을 따로 둔 프로젝트에 모은다(`Shop.Tests/`)
  /(^|\/)[^/]*\.?(Unit|Integration)?Tests?\/.*\.(cs|fs|vb)$|Tests?\.(cs|fs|vb)$/,
];
const DOCUMENT = /\.(md|txt|adoc)$/i;

export function isTestFile(path: string): boolean {
  return TEST_FILE.some((re) => re.test(path));
}

/** 다시 돌려 볼 시험 명령과 그것이 보는 시험 파일. 시험만 바꿨거나 시험을 바꾸지 않았으면 없다. */
export function testsToProve(steps: readonly CheckStep[], changed: readonly string[]): Map<CheckStep, string[]> {
  const out = new Map<CheckStep, string[]>();
  if (!changed.some((f) => !isTestFile(f) && !DOCUMENT.test(f))) {
    return out;
  }
  const runners = steps.filter((s) => s.kind === 'test');
  for (const file of changed.filter(isTestFile)) {
    // 여러 폴더에 시험 명령이 있으면 가장 가까운 것이 본다
    const near = runners
      .filter((s) => s.dir === '' || `${dirOf(file)}/`.startsWith(`${s.dir}/`))
      .sort((a, b) => b.dir.length - a.dir.length)[0];
    if (near !== undefined) {
      out.set(near, [...(out.get(near) ?? []), file]);
    }
  }
  return out;
}

/** `o.root` 에는 수정 전 코드와 이번 시험 파일이 놓여 있어야 한다. */
export async function proveTests(o: RunStepsOptions, wanted: ReadonlyMap<CheckStep, readonly string[]>): Promise<StepResult[]> {
  const out: StepResult[] = [];
  for (const [step, files] of wanted) {
    if (o.aborted()) {
      break;
    }
    const r = await runOne(o, step);
    if (o.aborted()) {
      break;
    }
    out.push(judged(step, files, r));
  }
  return out;
}

function judged(step: CheckStep, files: readonly string[], r: Outcome | null): StepResult {
  const name = `새 시험이 수정 전 코드에서 실패하는지 — ${stepName(step)}`;
  const elapsedMs = r?.elapsedMs ?? 0;
  if (r === null || r.end !== 'exit') {
    return { name, status: 'skip', output: `확인하지 못함: ${r?.text ?? '수정 전 코드에서 의존성을 설치하지 못했습니다'}`, elapsedMs };
  }
  if (r.ok) {
    return { name, status: 'skip', output: `${PASSES_BEFORE}\n${files.join('\n')}`, elapsedMs };
  }
  return { name, status: 'ok', output: r.text, elapsedMs };
}
