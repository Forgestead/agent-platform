import { changesChecks, detectChecks, NODE_INSTALL, withCommand } from '../checks/detect.ts';
import { proveTests, testsToProve } from '../checks/new-tests.ts';
import { GateMemory, runSteps, type RunStepsOptions } from '../checks/run-steps.ts';
import { type CheckPlan, KIND_LABEL, stepName } from '../checks/step.ts';
import { errorText } from '../ops/alerts.ts';
import { ERROR, INFO, type IssueEventBus } from './event-bus.ts';
import type { GitRunner } from './git-runner.ts';
import type { IssueSession } from './session.ts';
import type { Check } from './verify-report.ts';

export interface IssueGateDeps {
  readonly git: Pick<GitRunner, 'gateTree'>;
  readonly events: Pick<IssueEventBus, 'emit'>;
  /** 프로젝트 설정에서 검사 관문을 켰는가. */
  readonly on: (projectPath: string) => boolean;
  /** 정해 둔 검사 명령(프로젝트 설정 → `.env`). 있으면 찾은 명령 대신 돌린다. */
  readonly command: (projectPath: string) => string | null;
  /** 바뀐 파일 하나하나의 검사(`VerifyService.fileChecks`). */
  readonly fileChecks: (dir: string, files: readonly string[], aborted: () => boolean) => Promise<Check[]>;
  readonly timeoutMs: number;
  readonly run?: RunStepsOptions['run'];
}

type GateSession = Pick<IssueSession, 'id' | 'projectPath' | 'issueNumber' | 'baseBranch' | 'defaultBranch'>;
type SessionKey = Pick<IssueSession, 'projectPath' | 'issueNumber'>;

interface Memory {
  readonly before: string;
  readonly plan: CheckPlan;
  readonly gate: GateMemory;
}

/**
 * 검사 관문: 수정 전 코드에서 찾은 검사(타입, 린트, 빌드, 시험, MyBatis 매퍼)를 따로 둔 작업트리에서 돌리고, 새로 생긴 실패만 실패로 적는다.
 * 돌릴 명령은 **수정 전 코드**에서 정한다. 명령이 부르는 스크립트나 설정을 세션이 고쳤으면 `hold` 를 달아 사람이 보게 한다.
 */
export class IssueGate {
  readonly #d: IssueGateDeps;
  readonly #memory = new Map<string, Memory>();

  constructor(deps: IssueGateDeps) {
    this.#d = deps;
  }

  on(projectPath: string): boolean {
    return this.#d.on(projectPath);
  }

  /** 세션 작업트리(`dir`)의 지금 내용을 검사한다. 준비하지 못하면 이유를 적은 「건너뜀」 하나(사람이 보게 `hold`). */
  async runChecks(s: GateSession, dir: string, aborted: () => boolean): Promise<Check[]> {
    try {
      const base = s.baseBranch ?? s.defaultBranch ?? '';
      if (base === '') {
        throw new Error('기준 브랜치를 알 수 없습니다');
      }
      const tree = await this.#d.git.gateTree(dir, base);
      let memory = this.#memory.get(keyOf(s));
      if (memory === undefined || tree.fresh || memory.before !== tree.before) {
        await tree.use('before');
        const plan = await this.#plan(tree.dir, s.projectPath);
        memory = { before: tree.before, plan, gate: new GateMemory() };
        this.#memory.set(keyOf(s), memory);
        this.#tellPlan(s.id, plan);
      }
      const options: RunStepsOptions = {
        root: tree.dir,
        steps: memory.plan.steps,
        timeoutMs: this.#d.timeoutMs,
        aborted,
        compare: { use: (which) => tree.use(which), memory: memory.gate },
        onStart: (name, before) => this.#d.events.emit(s.id, INFO, `검사 실행 ${name}${before ? ' — 수정 전 코드에서 비교' : ''}`),
        ...(this.#d.run === undefined ? {} : { run: this.#d.run }),
      };
      const results = await runSteps(options);
      if (!aborted() && results.every((r) => r.status !== 'fail')) {
        const passed = memory.plan.steps.filter((c) => results.some((r) => r.name === stepName(c) && r.status === 'ok'));
        const wanted = testsToProve(passed, tree.changed);
        if (wanted.size > 0) {
          await tree.useTests([...wanted.values()].flat());
          results.push(...(await proveTests(options, wanted)));
        }
      }
      const checks: Check[] = results.map((r) => ({
        name: r.name,
        ok: r.status !== 'fail',
        skipped: r.status === 'skip',
        output: r.output,
        elapsedMs: r.elapsedMs,
      }));
      // package.json 이 있는 폴더의 스크립트는 그 프로젝트의 린트와 빌드가 본다(ES 모듈은 `node --check` 가 틀렸다고 할 수 있다)
      const covered = memory.plan.steps.filter((c) => c.id.startsWith(NODE_INSTALL)).map((c) => (c.dir === '' ? '' : `${c.dir}/`));
      const loose = tree.changed.filter((f) => !/\.jsp?$/i.test(f) || !covered.some((d) => f.startsWith(d)));
      checks.push(...(await this.#d.fileChecks(dir, loose, aborted)));
      const touched = tree.changed.filter(changesChecks);
      if (touched.length > 0) {
        checks.push(
          note('검사 설정 변경', `검사 명령이나 결과를 바꿀 수 있는 파일이 바뀌었습니다. 직접 확인하세요\n${touched.join('\n')}`),
        );
      }
      return checks.length === 0
        ? [
            note(
              '검사',
              '이 프로젝트에서 실행할 검사를 찾지 못했습니다. 설정 → 대상 프로젝트의 「검사 명령」에 적으면 그 명령을 실행합니다',
            ),
          ]
        : checks;
    } catch (e) {
      this.#d.events.emit(s.id, ERROR, '검사를 준비하지 못했습니다', errorText(e));
      return [note('검사', `검사를 준비하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`)];
    }
  }

  /** 수정 세션에 더 허용할 도구: 이 세션의 검사 명령(검사를 한 번 돌린 뒤부터 안다). 뒤에 아무 패키지나 붙일 수 있는 설치 명령은 열지 않는다. */
  tools(s: SessionKey): string[] {
    const steps = this.#memory.get(keyOf(s))?.plan.steps ?? [];
    return steps
      .filter((c) => c.command !== null && !/[(),]/.test(c.display) && (c.kind !== 'install' || c.id.startsWith(NODE_INSTALL)))
      .map((c) => `Bash(${c.display}:*)`);
  }

  /** 세션이 끝났다(작업트리와 함께 버린다). */
  forget(s: SessionKey): void {
    this.#memory.delete(keyOf(s));
  }

  async #plan(root: string, projectPath: string): Promise<CheckPlan> {
    const plan = await detectChecks(root);
    const command = this.#d.command(projectPath);
    return command === null ? plan : withCommand(plan, command);
  }

  #tellPlan(id: number, plan: CheckPlan): void {
    const steps = plan.steps.map((s) => `${KIND_LABEL[s.kind]}: ${s.display}${s.dir === '' ? '' : ` (${s.dir})`}`);
    this.#d.events.emit(id, INFO, `수정 전 코드에서 찾은 검사 ${steps.length}개`, [...steps, ...plan.notes].join('\n'));
  }
}

function keyOf(s: SessionKey): string {
  return `${s.projectPath.toLowerCase()}#${s.issueNumber}`;
}

function note(name: string, output: string): Check {
  return { name, ok: true, skipped: true, output, elapsedMs: 0, hold: true };
}
