import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { FoundCheck } from '../api/settings.ts';
import type { WorkspaceCheckResult, WorkspaceCheckRun, WorkspaceChecks } from '../api/workspace.ts';
import { detectChecks } from '../checks/detect.ts';
import { runSteps } from '../checks/run-steps.ts';
import { type CheckStep, KIND_LABEL, stepName } from '../checks/step.ts';
import type { WorkspaceContext } from './service-context.ts';
import { messageOf } from './service-shared.ts';

/** 검사가 도는 동안의 안내 글(「… 중입니다」). */
export const CHECKING = '검사를 실행하는';

const DEFAULT_TIMEOUT_MS = 900_000;

/** 대화에 넣는 글에서 실패 하나의 출력 상한(글자). 요청 상한(`MAX_QUESTION`) 안에 들게 전체도 자른다. */
const OUTPUT_IN_REPORT = 4_000;
const REPORT_MAX = 16_000;

interface Run {
  aborted: boolean;
  running: boolean;
  current: string | null;
  readonly startedAt: Date;
  results: readonly WorkspaceCheckResult[];
}

/**
 * 작업 공간의 「검사」: 폴더에서 찾은 검사를 그 자리에서 돌리고 결과를 보여 준다. 대화에 넣는 것은 사용자가 한다.
 * 의존성은 설치하지 않고(사용자가 받아 둔 것을 쓴다), 파일을 고쳐 쓰는 명령은 뺀다. 도는 동안 그 작업 공간의 요청을 받지 않는다.
 */
export class WorkspaceCheckRuns {
  readonly #c: WorkspaceContext;
  readonly #runs = new Map<number, Run>();

  constructor(c: WorkspaceContext) {
    this.#c = c;
  }

  running(): number {
    return [...this.#runs.values()].filter((r) => r.running).length;
  }

  async view(id: number): Promise<WorkspaceChecks> {
    const { steps, notes } = await this.#find(this.#c.root(id));
    const run = this.#runs.get(id);
    return { checks: steps.map(found), notes, run: run === undefined ? null : runView(run) };
  }

  async start(id: number, ids: readonly string[]): Promise<string> {
    const root = this.#c.root(id);
    const steps = (await this.#find(root)).steps.filter((s) => ids.includes(s.id));
    if (steps.length === 0) {
      throw new InputError('실행할 검사를 선택하세요.');
    }
    // 여기부터 `await` 가 없다: 확인과 표시 사이에 다른 요청이 끼어들지 못한다
    if (this.#c.d.store.findActiveIn(id).length > 0) {
      throw new InputError('요청을 처리하는 중입니다. 끝난 뒤 검사하세요.');
    }
    const busy = this.#c.fileWork.get(id);
    if (busy !== undefined) {
      throw new InputError(`${busy} 중입니다. 끝난 뒤 검사하세요.`);
    }
    this.#c.fileWork.set(id, CHECKING);
    const run: Run = { aborted: false, running: true, current: null, startedAt: new Date(this.#c.now()), results: [] };
    this.#runs.set(id, run);
    void this.#run(id, root, steps, run);
    return `검사 ${steps.length}개를 시작했습니다.`;
  }

  abort(id: number): string {
    const run = this.#runs.get(id);
    if (run === undefined || !run.running) {
      return '실행 중인 검사가 없습니다.';
    }
    run.aborted = true;
    return '검사를 중단합니다.';
  }

  async #run(id: number, root: string, steps: readonly CheckStep[], run: Run): Promise<void> {
    try {
      run.results = await runSteps({
        root,
        steps,
        timeoutMs: this.#c.d.checkTimeoutMs ?? DEFAULT_TIMEOUT_MS,
        aborted: () => run.aborted,
        onStart: (name) => {
          run.current = name;
        },
      });
    } catch (e) {
      log.warn(`작업 공간 #${id} 검사 오류: ${String(e)}`);
      run.results = [{ name: '검사', status: 'fail', output: messageOf(e), elapsedMs: 0 }];
    } finally {
      run.running = false;
      run.current = null;
      this.#c.fileWork.delete(id);
    }
  }

  async #find(root: string): Promise<{ steps: CheckStep[]; notes: string[] }> {
    const plan = await detectChecks(root, { installed: true });
    const notes = [...plan.notes];
    const steps: CheckStep[] = [];
    for (const s of plan.steps) {
      if (s.rewrites) {
        notes.push(`${stepName(s)}: 파일을 수정하는 명령이라 뺐습니다`);
      } else if (s.kind !== 'install') {
        steps.push({ ...s, needs: [] });
      }
    }
    return { steps, notes };
  }
}

function found(s: CheckStep): FoundCheck {
  return { id: s.id, label: KIND_LABEL[s.kind], command: s.display, dir: s.dir };
}

function runView(run: Run): WorkspaceCheckRun {
  return {
    running: run.running,
    current: run.current,
    startedAt: run.startedAt.toISOString(),
    results: run.results,
    aborted: run.aborted,
    report: run.running || run.aborted ? null : checkReport(run.results),
  };
}

const STATUS = { ok: '통과', fail: '실패', skip: '실행하지 못함' } as const;

/** 대화에 넣는 글. */
export function checkReport(results: readonly WorkspaceCheckResult[]): string {
  const failed = results.filter((r) => r.status === 'fail');
  const head =
    failed.length === 0 ? '이 폴더에서 실행한 검사 결과입니다.' : '이 폴더에서 실행한 검사가 실패했습니다. 원인을 찾아 고쳐 주세요.';
  const list = results.map((r) => `- ${STATUS[r.status]}: ${r.name}`).join('\n');
  const details = failed.map((r) => {
    const out = r.output.length > OUTPUT_IN_REPORT ? `… (앞부분 생략)\n${r.output.slice(-OUTPUT_IN_REPORT)}` : r.output;
    return `${r.name}\n\`\`\`\n${out.replaceAll('```', "'''")}\n\`\`\``;
  });
  const text = [`${head}\n\n${list}`, ...details].join('\n\n');
  return text.length <= REPORT_MAX ? text : `${text.slice(0, REPORT_MAX)}\n\`\`\`\n… (이하 생략)`;
}
