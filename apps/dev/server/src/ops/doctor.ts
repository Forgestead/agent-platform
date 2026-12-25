import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { type EnvMap, isBlank, readEnvFile } from '@forgestead/agent-core/config/env.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { osName } from '@forgestead/agent-core/platform/os.ts';

import type { CodingAgent } from '../agent/coding-agent.ts';
import type { DoctorReport, DoctorSummary } from '../api/settings.ts';
import { ENV_FILE } from '../boot/env-template.ts';
import { findLegacyKeys } from '../boot/legacy-env.ts';
import type { GitHubConfig } from '../config/github.ts';
import type { IssueConfig } from '../config/issue.ts';
import type { AppDatabase } from '../db/open.ts';
import { type Check, check } from './check.ts';
import {
  agentCheck,
  blockedReadRoots,
  databaseCheck,
  firstLine,
  gitBashCheck,
  gitHint,
  isRegularFile,
  legacyEnvCheck,
  loginCheck,
  readScopeCheck,
  reviewCheck,
  runtimeCheck,
  toolCheck,
  workDirCheck,
  type WorkPlace,
} from './doctor-checks.ts';
import { githubCheck, type GitHubProbe } from './github-check.ts';

/**
 * 설치 점검: 이 PC 에서 플랫폼이 제대로 돌 준비가 됐는지 항목별로 확인한다(설정 탭 「시스템」 구획의 「설치 점검」, 새 PC 에 설치했을 때의 길잡이).
 * 각 항목은 ok / warn(동작하지만 일부 기능 제한) / fail(핵심 기능 불가) / off(끔) 와 고치는 방법 한 줄을 낸다.
 * 외부 프로세스·네트워크를 부르므로 결과를 60초 기억한다. LLM 토큰은 쓰지 않는다. 비밀값은 싣지 않는다.
 *
 * 항목과 순서는 Java `Doctor` 와 같다. 다른 점:
 * - 실행 환경: Java 버전 대신 Bun 버전. 데이터베이스: 외부·내장 PostgreSQL 대신 홈 폴더의 내장 DB(SQLite) 파일을 읽어 본다.
 * - 항목을 차례로가 아니라 함께 잰다(프로세스·GitHub 호출을 기다리는 시간이 겹친다). 응답의 항목 순서는 그대로다.
 * - 재는 중에 들어온 요청은 같은 결과를 기다린다(Java 는 동시에 「다시 점검」하면 두 번 쟀다).
 * - 작업 디렉터리: 홈 기준으로 풀고, 그 폴더 자신의 CLAUDE.md 도 본다(세션은 그 아래 폴더에서 돈다 — Java 는 상위만 봤다).
 * - Git 설치 안내를 OS 마다(macOS 에 apt 를 안내하지 않는다). Git Bash 는 Claude Code 가 보는 `CLAUDE_CODE_GIT_BASH_PATH` 도 본다.
 * - PR 리뷰(3.6.0): 리뷰가 켜져 있을 때만 `/code-review` 를 쓸 수 있는지 묻는다(GitHub 항목 다음).
 */

/** 결과를 기억하는 시간. */
export const DOCTOR_TTL_MS = 60_000;

export type { DoctorReport, DoctorSummary } from '../api/settings.ts';

/** 명령을 돌려 출력 첫 줄을 돌려준다. 실행 실패·시간 초과·오류 종료·빈 출력이면 null. */
export type ToolRunner = (cmd: readonly string[]) => Promise<string | null>;

export interface DoctorDeps {
  /** 홈(실행 폴더) — `.env`·DB·작업 디렉터리의 기준. */
  readonly home: string;
  readonly issue: Pick<IssueConfig, 'enabled' | 'label' | 'workDir'>;
  readonly github: GitHubConfig;
  readonly githubClient: GitHubProbe;
  /** 대상 저장소(화면에서 고른 값이 먼저 — `IssueProjects.projects()`). */
  readonly projects: () => readonly string[];
  /** PR 뒤 자동화가 켜져 있는가(PR 만들기 + 설정) — 켜져 있으면 GitHub 항목이 CI 읽기 권한도 본다. */
  readonly prAutomation: () => boolean;
  /**
   * 코딩 에이전트 포트. 토큰 없는 것만 부른다: `selfTest()`(Claude Code `--version`), PR 리뷰가 켜져 있으면 `reviewSupport()`,
   * 버전 안내에 쓸 `health()`(즉시 응답).
   */
  readonly agent: Pick<CodingAgent, 'provider' | 'selfTest'> & Partial<Pick<CodingAgent, 'reviewSupport' | 'health'>>;
  /**
   * PR 리뷰가 도는 설정인가(PR 뒤 자동화가 켜져 있고 리뷰 수준이 꺼짐이 아니다). 없으면 꺼진 것으로 본다 —
   * 그때는 `reviewSupport()` 를 부르지 않는다(Claude Code 를 한 번 띄운다).
   */
  readonly reviewWanted?: () => boolean;
  readonly database: Pick<AppDatabase, 'db' | 'file'>;
  /** Claude Code 로그인 파일(`USAGE_CREDENTIALS_FILE` — 사용량 화면과 같은 파일). 없으면 `~/.claude/.credentials.json`. */
  readonly credentialsFile?: string | null;
  /** OS 환경변수(옛 키 찾기·Git Bash 위치). 기본 `process.env`. */
  readonly osEnv?: EnvMap;
  /** 세션의 작업 자리(홈·작업 디렉터리·플랫폼 관리 저장소·작업 공간 폴더). 없으면 「세션 읽기 범위」 항목을 내지 않는다. */
  readonly workPlaces?: () => readonly WorkPlace[];
  /** 플랫폼 알림 폴더(`FORGESTEAD_RUN_DIR`). */
  readonly runDir?: string | null;
  // ── 시험용
  readonly run?: ToolRunner;
  readonly isFile?: (path: string) => boolean;
  /** 표시용 OS 이름(`osName()` 과 같은 값: Windows·macOS·Linux). */
  readonly os?: string;
  readonly userHome?: string;
  readonly now?: () => number;
}

export class Doctor {
  readonly #deps: DoctorDeps;
  readonly #run: ToolRunner;
  readonly #isFile: (path: string) => boolean;
  readonly #os: string;
  readonly #userHome: string;
  readonly #now: () => number;
  #cache: { readonly at: number; readonly checks: readonly Check[] } | null = null;
  #inflight: Promise<readonly Check[]> | null = null;

  constructor(deps: DoctorDeps) {
    this.#deps = deps;
    this.#run = deps.run ?? ((cmd) => firstLine(cmd));
    this.#isFile = deps.isFile ?? isRegularFile;
    this.#os = deps.os ?? osName();
    this.#userHome = deps.userHome ?? homedir();
    this.#now = deps.now ?? Date.now;
  }

  /** 화면 응답: 요약 + 항목 + 설정 파일 경로. `refresh` 면 기억한 결과를 버리고 다시 잰다. */
  async report(refresh = false): Promise<DoctorReport> {
    const checks = await this.checks(refresh);
    return { ...summarize(checks), checks, envFile: join(this.#deps.home, ENV_FILE) };
  }

  /** 설정이 바뀌었다: 기억한 결과를 버린다. */
  forget(): void {
    this.#cache = null;
  }

  /** 항목들. 60초 안이면 기억한 결과, 재는 중이면 그 결과를 함께 기다린다. 예외를 던지지 않는다. */
  checks(refresh = false): Promise<readonly Check[]> {
    const cached = this.#cache;
    if (!refresh && cached !== null && this.#now() - cached.at < DOCTOR_TTL_MS) {
      return Promise.resolve(cached.checks);
    }
    if (this.#inflight === null) {
      this.#inflight = this.#measure().finally(() => {
        this.#inflight = null;
      });
    }
    return this.#inflight;
  }

  async #measure(): Promise<readonly Check[]> {
    const d = this.#deps;
    const env = d.osEnv ?? process.env;
    const windows = this.#os === 'Windows';
    // `--version` 은 한 번만 돌린다(코딩 에이전트 항목과 PR 리뷰 항목이 함께 기다린다)
    let probing: ReturnType<CodingAgent['selfTest']> | null = null;
    const agent = { provider: d.agent.provider, selfTest: () => (probing ??= d.agent.selfTest()) };
    const items: Promise<Check>[] = [
      this.#safe('runtime', '실행 환경', () => runtimeCheck(this.#os, d.home)),
      this.#safe('db', '데이터베이스', () => databaseCheck(d.database, d.home)),
      this.#safe('agent', '코딩 에이전트', () => agentCheck(agent)),
      this.#safe('login', 'Claude 로그인', () => this.#login()),
      this.#safe('git', 'Git', () => toolCheck(this.#run, 'git', 'Git', ['git', '--version'], 'fail', gitHint(this.#os))),
      this.#safe('github', 'GitHub', () =>
        githubCheck(d.issue, d.github, d.githubClient, d.projects(), new Date(this.#now()), { prAutomation: d.prAutomation() }),
      ),
      this.#safe('review', 'PR 리뷰', () => reviewCheck(d.agent, d.reviewWanted?.() ?? false, () => agent.selfTest())),
      this.#safe('legacyEnv', '옛 설정 키', () => {
        const fileEnv = readEnvFile(join(d.home, ENV_FILE));
        return legacyEnvCheck(findLegacyKeys(fileEnv.keys(), Object.keys(env), (key) => !isBlank(fileEnv.get(key))));
      }),
      this.#safe('workdir', '작업 디렉터리', () => workDirCheck(resolve(d.home, d.issue.workDir || 'work'), this.#isFile)),
      ...(d.workPlaces === undefined
        ? []
        : [
            this.#safe('readScope', '세션 읽기 범위', () =>
              readScopeCheck(d.workPlaces!(), blockedReadRoots(d.runDir, this.#userHome), this.#userHome),
            ),
          ]),
      this.#safe('node', 'Node.js', () =>
        toolCheck(
          this.#run,
          'node',
          'Node.js',
          ['node', '--version'],
          'warn',
          'JS 문법 검사(node --check)와 npx 기반 MCP 서버에 필요합니다. 없으면 그 검사만 생략됩니다.',
        ),
      ),
    ];
    if (windows) {
      items.push(this.#safe('bash', 'Git Bash', () => gitBashCheck(env, this.#userHome, this.#isFile)));
    }
    const checks = await Promise.all(items);
    this.#cache = { at: this.#now(), checks };
    return checks;
  }

  #login(): Check {
    const custom = this.#deps.credentialsFile ?? null;
    const file = custom ?? join(this.#userHome, '.claude', '.credentials.json');
    return loginCheck(this.#isFile(file), this.#os, file, custom !== null);
  }

  /** 항목 하나가 예외를 던져도 나머지는 낸다(그 항목은 실패로, 오류 글은 이름만 — 자격 증명이 섞인 글이 나가지 않게). */
  async #safe(key: string, name: string, work: () => Check | Promise<Check>): Promise<Check> {
    try {
      return await work();
    } catch (e) {
      log.warn(`설치 점검 항목 오류(${key}): ${e instanceof Error ? e.name : typeof e}`);
      return check(
        key,
        name,
        'fail',
        `점검 중 오류(${e instanceof Error ? e.name : typeof e})`,
        '다시 점검해 보고, 계속되면 기동 로그를 확인하세요.',
      );
    }
  }
}

/** 요약: 가장 나쁜 상태(fail > warn > ok)와 개수. */
export function summarize(checks: readonly Check[]): DoctorSummary {
  const fail = checks.filter((c) => c.status === 'fail').length;
  const warn = checks.filter((c) => c.status === 'warn').length;
  return { status: fail > 0 ? 'fail' : warn > 0 ? 'warn' : 'ok', fail, warn, total: checks.length };
}
