import { statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { isWindows, shellLine, viaShell } from '@forgestead/agent-core/platform/os.ts';

import { PASSES_BEFORE } from '../checks/new-tests.ts';
import { ABORT_POLL_MS, outcomeText, runCheckCommand } from '../checks/run-command.ts';
import { SAME_BEFORE } from '../checks/run-steps.ts';
import type { VerifyConfig } from '../config/issue.ts';
import type { Library } from '../skill/libraries.ts';
import { type IssueSession, sessionRef } from './session.ts';
import { syntaxChecks } from './syntax-check.ts';
import { withoutGlance } from './text-util.ts';
import { abbreviate, type Check, indent, isBlank, report, VERIFY_FAILED } from './verify-report.ts';

/**
 * 검증 단계의 결정적 검사: 코드를 쓴 모델의 보고와 무관하게 플랫폼이 직접 돌린다.
 *
 * - 바뀐 .js → `node --check`, 바뀐 .py, .rb, .php → 그 언어의 문법 검사(`syntax-check.ts`)
 * - 바뀐 .jsp → 검사 도구가 없어 건너뜀(SKIP)으로 보고하고 리뷰어가 코드로 확인
 * - 프로젝트 빌드 명령 — `ISSUE_VERIFY_COMMANDS` 의 프로젝트별 명령, 없으면 pom.xml → `mvn -o -q compile`, gradle → `gradlew compileJava`,
 *   go.mod → `go vet ./...`. 작업트리에 결과를 남기거나 의존성을 받아야 하는 스택은 「자동 검사」(`gate.ts`)가 본다
 *
 * 리뷰어 프롬프트 생성과 판정 해석도 여기 둔다. 실행 중 중단이 요청되면 돌던 검사를 죽이고 다음 검사로 넘어가지 않는다.
 * 검사 명령은 자격 차단 환경(`platform/credential-block.ts`)에서 돈다 — `GH_TOKEN`·ssh-agent 가 있어야 하는 빌드는 여기서 실패한다.
 *
 * 보고서 글(`[OK]/[SKIP]/[FAIL]`, 검사 이름, 건너뜀·타임아웃 문구)과 리뷰어 프롬프트는 화면 계약이다 —
 * 에이전트 화면의 검증 탭이 이 틀로 배지를 그리고, 질의 검증도 `parseVerdict` 를 다시 쓴다.
 */

export interface VerifyServiceOptions {
  /** 걸린 시간을 재는 시계(밀리초). */
  readonly now?: () => number;
  /** 검사 명령이 도는 동안 중단 요청을 확인하는 주기. */
  readonly abortPollMs?: number;
  /** 프로젝트 설정(설정 → 대상 프로젝트)의 검사 명령. 있으면 `.env` 의 `ISSUE_VERIFY_COMMANDS` 보다 먼저다. */
  readonly projectCommand?: (projectPath: string) => string | null;
}

/** 리뷰어 프롬프트에 쓰는 세션 필드. */
export type ReviewedSession = Pick<
  IssueSession,
  'projectPath' | 'issueNumber' | 'issueTitle' | 'designText' | 'changeSummary' | 'verifyResult'
>;

/** `node --check` 한 파일의 상한. */
const JS_CHECK_TIMEOUT_MS = 60_000;

export class VerifyService {
  readonly #verify: VerifyConfig;
  readonly #now: () => number;
  readonly #abortPollMs: number;
  readonly #projectCommand: ((projectPath: string) => string | null) | null;

  constructor(verify: VerifyConfig, options: VerifyServiceOptions = {}) {
    this.#verify = verify;
    this.#now = options.now ?? Date.now;
    this.#abortPollMs = options.abortPollMs ?? ABORT_POLL_MS;
    this.#projectCommand = options.projectCommand ?? null;
  }

  cfg(): VerifyConfig {
    return this.#verify;
  }

  enabled(): boolean {
    return this.#verify.enabled;
  }

  // ---------------------------------------------------------------- 결정적 검사

  /**
   * 플랫폼이 직접 돌리는 검사 전부. `aborted` 가 true 를 돌려주면 남은 검사는 건너뛴다.
   * `changedFiles` 는 worktree 기준 상대 경로(`/` 구분)다.
   */
  async runChecks(
    worktree: string,
    projectPath: string | null | undefined,
    changedFiles: readonly string[],
    aborted: () => boolean,
  ): Promise<Check[]> {
    const out = await this.fileChecks(worktree, changedFiles, aborted);
    if (!aborted()) {
      const build = this.buildCommand(worktree, projectPath);
      if (build === null) {
        out.push({
          name: '빌드',
          ok: true,
          skipped: true,
          output: '빌드 명령을 정하지 못해 건너뜀(설정 → 대상 프로젝트의 검사 명령 또는 .env의 ISSUE_VERIFY_COMMANDS에 지정 가능)',
          elapsedMs: 0,
        });
      } else {
        out.push(await this.#exec(`빌드: ${displayCmd(build).join(' ')}`, worktree, build, this.#verify.commandTimeoutMs, aborted));
      }
    }
    return out;
  }

  /** 바뀐 파일 하나하나로 보는 검사: `.js`, `.py`, `.rb`, `.php` 문법, `.jsp` 안내. */
  async fileChecks(worktree: string, changedFiles: readonly string[], aborted: () => boolean): Promise<Check[]> {
    const out: Check[] = [];
    const js: string[] = [];
    const others: string[] = [];
    const jsp: string[] = [];
    for (const f of changedFiles) {
      if (!isRegularFile(resolve(worktree, f))) {
        continue; // 삭제된 파일
      }
      const l = f.toLowerCase();
      if (l.endsWith('.js') && !l.includes('/lib/') && !l.includes('.min.')) {
        js.push(f);
      } else if (l.endsWith('.jsp')) {
        jsp.push(f);
      } else {
        others.push(f);
      }
    }
    if (js.length > 0 && !aborted()) {
      // node --check 는 파일 1개씩: 하나라도 실패하면 FAIL
      let sb = '';
      let ok = true;
      let ran = 0;
      const t0 = this.#now();
      for (const f of js) {
        if (aborted()) {
          break; // 중단됐으면 남은 파일은 돌리지 않는다
        }
        const c = await this.#exec(`node --check ${f}`, worktree, ['node', '--check', f], JS_CHECK_TIMEOUT_MS, aborted);
        if (c.skipped) {
          // node 가 없다(실행 불가): 통과로 적지 않는다 — 돈 검사가 없으면 리뷰 확인 자동이 올리지 않는다
          sb += `SKIP ${f}\n${indent(c.output)}\n`;
          continue;
        }
        ran += 1;
        sb += `${c.ok ? 'OK   ' : 'FAIL '}${f}\n`;
        if (!c.ok) {
          ok = false;
          sb += `${indent(c.output)}\n`;
        }
      }
      out.push({ name: `JS 문법(node --check) ${js.length}개`, ok, skipped: ran === 0, output: sb.trim(), elapsedMs: this.#now() - t0 });
    }
    for (const { name, command } of await syntaxChecks(worktree, others)) {
      if (aborted()) {
        break;
      }
      const c = await this.#exec(name, worktree, command, JS_CHECK_TIMEOUT_MS, aborted);
      // 이 PC 의 언어 판이 저장소와 다르면 새 문법을 오류로 본다. 실패로 막지 않고 리뷰어가 보게 적는다
      out.push(
        c.ok || aborted()
          ? c
          : {
              ...c,
              ok: true,
              skipped: true,
              output: `${indent(c.output)}\n이 PC의 언어 버전이 저장소와 다르면 오류가 아닐 수 있음 — 리뷰어가 코드로 확인`,
            },
      );
    }
    if (jsp.length > 0 && !aborted()) {
      out.push({
        name: `JSP 컴파일 ${jsp.length}개`,
        ok: true,
        skipped: true,
        output: 'JSP 컴파일 검사는 제공하지 않아 건너뜀 — 리뷰어가 코드로 확인',
        elapsedMs: 0,
      });
    }
    return out;
  }

  /** 프로젝트 설정 → `.env` → 빌드 도구 자동 감지. null 이면 생략. */
  buildCommand(worktree: string, projectPath: string | null | undefined): string[] | null {
    const configured = this.configuredCommand(projectPath);
    if (configured !== null) {
      return shellLine(configured);
    }
    if (isRegularFile(join(worktree, 'pom.xml'))) {
      return viaShell('mvn', '-o', '-q', '-B', '-DskipTests', '-Dmaven.test.skip=true', 'compile');
    }
    if (!isWindows() && isRegularFile(join(worktree, 'gradlew'))) {
      return ['sh', 'gradlew', '--no-daemon', '-q', 'compileJava'];
    }
    if (isWindows() && isRegularFile(join(worktree, 'gradlew.bat'))) {
      return viaShell('gradlew.bat', '--no-daemon', '-q', 'compileJava'); // 데몬이 남으면 작업 폴더의 파일을 잡은 채 남는다
    }
    if (isRegularFile(join(worktree, 'build.gradle')) || isRegularFile(join(worktree, 'build.gradle.kts'))) {
      return viaShell('gradle', '--no-daemon', '-q', 'compileJava');
    }
    if (isRegularFile(join(worktree, 'go.mod'))) {
      return viaShell('go', 'vet', './...');
    }
    return null;
  }

  /** 이 프로젝트의 검사 명령: 프로젝트 설정 → `.env` 의 `ISSUE_VERIFY_COMMANDS`. 없으면 null(빌드 도구 자동 감지로). */
  configuredCommand(projectPath: string | null | undefined): string | null {
    if (projectPath != null && this.#projectCommand !== null) {
      const own = (this.#projectCommand(projectPath) ?? '').trim();
      if (own !== '') {
        return own;
      }
    }
    return this.envCommand(projectPath);
  }

  /** `group/repo=cmd;group/repo2=cmd` 에서 이 프로젝트의 명령. 대소문자 무시, 끝부분(repo) 일치도 받는다. */
  envCommand(projectPath: string | null | undefined): string | null {
    const all = this.#verify.commands;
    if (all == null || all.trim() === '' || projectPath == null) {
      return null;
    }
    const p = projectPath.toLowerCase();
    let suffixHit: string | null = null;
    for (const entry of all.split(';')) {
      const eq = entry.indexOf('=');
      if (eq <= 0) {
        continue;
      }
      const key = entry.slice(0, eq).trim().toLowerCase();
      const cmd = entry.slice(eq + 1).trim();
      if (cmd === '') {
        continue;
      }
      if (key === p) {
        return cmd; // 정확 일치 우선
      }
      if (suffixHit === null && p.endsWith(`/${key}`)) {
        suffixHit = cmd;
      }
    }
    return suffixHit;
  }

  /**
   * 명시한 검사 명령 하나만 돌린다(§2-3 의 로컬 검사 — CI 가 없을 때). 프로젝트 설정 → `.env` 의 명령, 없으면 null.
   * 빌드 도구 자동 감지(`buildCommand`)는 쓰지 않는다 — 컴파일만 하는 검사를 「CI 통과」로 치지 않는다.
   */
  async runCommand(worktree: string, projectPath: string | null | undefined, aborted: () => boolean): Promise<Check | null> {
    const cmd = this.configuredCommand(projectPath);
    if (cmd === null) {
      return null;
    }
    return this.#exec(`검사 명령: ${cmd}`, worktree, shellLine(cmd), this.#verify.commandTimeoutMs, aborted);
  }

  /** 명령 하나를 돌려 검사 결과로 만든다. 출력은 마지막 줄들만 남긴다. */
  async #exec(name: string, cwd: string, cmd: readonly string[], timeoutMs: number, aborted: () => boolean): Promise<Check> {
    const r = await runCheckCommand(cmd, { cwd, timeoutMs, aborted, now: this.#now, abortPollMs: this.#abortPollMs });
    return {
      name,
      ok: r.end === 'unavailable' || r.code === 0,
      skipped: r.end === 'unavailable',
      output: outcomeText(r, timeoutMs),
      elapsedMs: r.elapsedMs,
    };
  }

  // ---------------------------------------------------------------- 리뷰어

  /** 독립 리뷰어 프롬프트. 이슈·설계·수정 보고·diff·플랫폼 검사 결과를 주고 PASS/FAIL 을 받는다. */
  reviewerPrompt(
    s: ReviewedSession,
    issueDescription: string | null | undefined,
    diff: string | null | undefined,
    checks: readonly Check[],
    round: number,
    hasDocs = false,
    hasConventions = false,
    libraries: readonly Library[] = [],
  ): string {
    let sb = '';
    sb += `다음 이슈를 고친 변경이 이슈를 실제로 해결하는지, 회귀 위험은 없는지 독립적으로 검증하세요(검증 ${round}회차).\n\n`;
    // 제목이 없으면 Java 처럼 'null' 이 적힌다(제목 없는 세션은 만들어지지 않는다)
    sb += `## 이슈 ${sessionRef(s)}\n${String(s.issueTitle)}\n`;
    if (!isBlank(issueDescription)) {
      sb += `${abbreviate(issueDescription, 4000)}\n`;
    }
    if (!isBlank(s.designText)) {
      sb += `\n## 승인된 설계안\n${abbreviate(withoutGlance(s.designText ?? ''), 4000)}\n`;
    }
    if (!isBlank(s.changeSummary)) {
      sb += `\n## 수정 세션의 보고(검증 대상 — 그대로 믿지 말 것)\n${abbreviate(s.changeSummary, 3000)}\n`;
    }
    // 이 결과는 앞 회차의 것이다(이번 것은 리뷰어가 답한 뒤에 적는다). 없으면 그것을 고친 줄을 설계에 없는 변경으로 본다
    const before = s.verifyResult?.startsWith(VERIFY_FAILED) ? s.verifyResult : null;
    if (before !== null) {
      sb += `\n## 앞 회차의 검증 결과(수정 세션이 이것을 받아 다시 고쳤다)\n${abbreviate(before, 6000)}\n`;
    }
    sb += `\n## 봇이 직접 돌린 검사\n${checks.length === 0 ? '(없음)' : report(checks)}\n`;
    const versions = libraries.filter((l) => l.places.length > 0).map(versionLine);
    if (versions.length > 0) {
      sb += `\n## 저장소가 쓰는 버전(빌드 파일에 적힌 것)\n${versions.join('\n')}\n`;
    }
    sb += `\n## git diff\n${isBlank(diff) ? '(변경 없음)' : diff}\n`;
    sb +=
      '\n검증 방법:\n' +
      '1) diff를 이슈·설계와 대조해 (a) 이슈의 원인이 실제로 제거됐는지 (b) 설계와 다른 변경이 섞였는지 (c) 널/예외/기존 동작 회귀 가능성을 확인.\n' +
      '   이슈의 요구는 글에 적힌 순서대로 하나도 빼지 않고 나눠, 저마다 그것을 지키는 코드를 찾아 대조하세요. ' +
      '무엇을 하는지만이 아니라 언제, 어떤 순서로, 어떤 값으로, 실패하면 어떻게 하는지도 글과 같아야 합니다. ' +
      '이슈에 적힌 것과 다르면 작아 보여도 FAIL입니다. 승인된 설계안이 이슈와 다르게 하기로 분명히 적은 것만 설계안을 따릅니다. ' +
      '이슈에도 설계안에도 없는 개선은 FAIL 사유가 아닙니다.\n' +
      '2) 필요한 파일은 Read/Grep으로 직접 열어 보세요. 시험·빌드 명령(npm test 등)은 허용된 도구가 아니면 ' +
      '거부되니 돌리지 말고, 위 「봇이 직접 돌린 검사」의 결과를 쓰세요.\n' +
      '   프레임워크나 라이브러리의 동작을 근거로 FAIL을 내려면, 그것이 이 저장소가 쓰는 버전의 동작인지 먼저 확인하세요. ' +
      `버전은 ${versions.length > 0 ? '위 「저장소가 쓰는 버전」과 ' : ''}빌드 파일(package.json, pom.xml, build.gradle, pyproject.toml, go.mod 등)에 있습니다. ` +
      '다른 메이저 버전의 동작(예: Vue 2 저장소에서 Vue 3의 동작)은 FAIL 사유가 아닙니다. ' +
      '쓰는 버전에서도 그런지 확신할 수 없으면 추측으로 FAIL을 내거나 수정 요청에 넣지 말고, 확인이 필요하다고 근거에만 적으세요.\n' +
      '3) 화면 동작은 코드로 판단하고 한계를 근거에 적으세요.\n' +
      '4) 봇 검사에 FAIL이 있으면 반드시 FAIL입니다.\n' +
      (checks.some((c) => c.output.startsWith(SAME_BEFORE))
        ? `   SKIP에 「${SAME_BEFORE}」라고 적힌 것은 이 변경 전부터 있던 실패입니다. 그 출력에 나온 오류는 FAIL 사유가 아니고, ` +
          '수정 요청에 넣지 마세요. 이슈가 그 실패를 고치라는 것일 때만 봅니다.\n'
        : '') +
      (checks.some((c) => c.output.startsWith(PASSES_BEFORE))
        ? `   SKIP에 「${PASSES_BEFORE}」라고 적힌 것은 그 시험이 이번 수정을 확인하지 못할 수 있다는 뜻입니다. 시험을 열어 보고, ` +
          '이슈나 설계안이 요구한 시험인데 고친 동작을 확인하지 않으면 FAIL이고 무엇을 확인해야 하는지 수정 요청에 적으세요. ' +
          '동작이 바뀌지 않는 변경이거나 원래 되던 동작을 지키는 시험이면 FAIL 사유가 아니니 근거에만 적으세요.\n'
        : '') +
      (before !== null
        ? '   앞 회차의 봇 검사 실패나 수정 요청을 고치려고 넣은 변경은 설계에 없어도 FAIL 사유가 아닙니다. ' +
          '앞 회차에서 실패한 검사가 이번에 FAIL이 아니면 그 실패는 고쳐진 것입니다.\n'
        : '') +
      (hasDocs
        ? "5) 참고 문서 인덱스에서 이 변경과 관련된 문서를 직접 찾고(설계안의 '## 근거 문서' 포함) 원문과 대조하세요. " +
          '이번 변경이 문서의 규칙을 어겼으면 FAIL이고, 근거에 문서 경로와 어긴 내용을 적으세요. ' +
          '문서가 이 변경 전부터 코드와 달랐던 것은 FAIL 사유가 아니니 근거에만 적으세요.\n'
        : '') +
      (hasConventions
        ? `${hasDocs ? 6 : 5}) 시스템 프롬프트의 「이 프로젝트의 코드 관례」를 항목마다 diff의 새 코드와 대조하세요. ` +
          '이번에 더하거나 고친 코드가 응답, 오류 처리, 데이터, 화면 동작, 공통 코드 사용에 관한 관례를 어겼으면 FAIL이고, ' +
          '수정 요청에 어긴 관례와 위치를 적으세요. ' +
          '이름, 순서, 배치처럼 동작이 달라지지 않는 관례를 어긴 것과 이번에 바꾸지 않은 코드가 관례와 다른 것은 FAIL 사유가 아니니 근거에만 적으세요. ' +
          '이슈에 적혀 있지 않아도 관례가 정한 동작(확인 창, 알림, 기록 등)을 넣은 것은 이슈를 어긴 것이 아닙니다. ' +
          '이슈의 글이 관례와 다르게 하라고 분명히 적었을 때만 이슈를 따릅니다.\n'
        : '') +
      '\n' +
      '출력은 다음 형식만(2500자 이내):\n' +
      '## 이슈의 요구\n(요구마다 한 줄: 요구를 줄인 글, 지킴 또는 어김, 근거가 되는 파일과 위치)\n' +
      '## 판정\nPASS 또는 FAIL (한 단어)\n' +
      '## 근거\n(확인한 것과 결과 3~6줄)\n' +
      "## 수정 요청\n(FAIL 일 때만: 수정 세션이 바로 고칠 수 있게 파일·위치·무엇을 어떻게. PASS면 '없음')";
    return sb;
  }
}

/** 버전이 하나면 `- Vue 2.7.16`, 폴더마다 다르면 버전마다 그것이 적힌 파일을 함께 적는다. */
function versionLine({ name, places }: Library): string {
  return places.length === 1
    ? `- ${name} ${places[0]!.version}`
    : `- ${name} ${places.map((p) => `${p.version}(${p.file})`).join(', ')}: 바뀐 파일이 속한 쪽의 버전을 보세요`;
}

function isRegularFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** 이름에 보일 명령: Windows 의 `cmd /c` 는 빼고, `.cmd` 파일은 경로 없이 이름만. */
function displayCmd(cmd: readonly string[]): string[] {
  const out: string[] = [];
  for (const c of cmd) {
    if (c === 'cmd' || c === '/c') {
      continue;
    }
    const slash = Math.max(c.lastIndexOf('\\'), c.lastIndexOf('/'));
    out.push(slash >= 0 && c.toLowerCase().endsWith('.cmd') ? c.slice(slash + 1) : c);
  }
  return out;
}
