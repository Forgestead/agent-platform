import { log } from '@forgestead/agent-core/log.ts';

import type { CreateIssueResult, OpenIssueItem, OpenIssueList, StartIssueResult } from '../api/agent.ts';
import { errorText } from '../ops/alerts.ts';
import { HELP } from './agent-command.ts';
import type { AgentContext } from './agent-context.ts';
import { DISABLED } from './agent-deps.ts';
import { INFO, STATE } from './event-bus.ts';
import { isClosed, type Issue } from './github-issues.ts';
import type { Project } from './github-repos.ts';
import { ownerRepo } from './github-shared.ts';
import { messageOf, PFX } from './pr-shared.ts';
import type { AddResult } from './projects-list.ts';
import type { OwnRepo } from './projects-repos.ts';
import { isActive, NEW, sessionRef } from './session.ts';
import { hasScanLabel } from './texts.ts';

const REF = /([A-Za-z0-9_.\-/]+)?#(\d+)/;

const URL_REF = /https?:\/\/[^/\s]+\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/issues\/(\d+)/;

/** `owner/repo#12`·`repo#12`·`#12`·이슈 URL 에서 저장소(없으면 null)와 번호를 읽는다. 못 읽으면 null. */
export function parseIssueSpec(spec: string): { path: string | null; number: number } | null {
  const url = URL_REF.exec(spec);
  if (url !== null) {
    return { path: url[1]!, number: Number(url[2]) };
  }
  const ref = REF.exec(spec);
  if (ref !== null) {
    return { path: ref[1] ?? null, number: Number(ref[2]) };
  }
  return null;
}

/** 채워 가며 만드는 결과(화면 계약은 읽기 전용). */
type Writable<T> = { -readonly [K in keyof T]: T[K] };

/** 이슈 목록·시작이 다루는 저장소 판정. `failure` 가 있으면 대상도 내 저장소도 아니다. */
type Located =
  { path: string; target: boolean; archived: boolean; failure: null } | { path: null; target: false; archived: false; failure: string };

interface StartResult {
  /** 이슈를 큐에 넣었는가. */
  ok: boolean;
  message: string;
}

/** 이슈 받기: 라벨 스캔, 화면의 이슈 목록과 시작, 수동 시작, 이슈 등록. */
export class AgentIntake {
  readonly #c: AgentContext;

  /** 신뢰할 수 없는 작성자라 건너뛴 이슈(이슈당 한 번만 로그). */
  readonly #untrustedLogged = new Set<string>();

  constructor(c: AgentContext) {
    this.#c = c;
  }

  /** 라벨 이슈 스캔 → NEW 세션 등록 → 자리가 있으면 다음 건 시작. 돌려주는 값: 새로 큐에 넣은 건수. */
  async scan(): Promise<number> {
    const { projects, github, sessions, events, notifier } = this.#c.d;
    const label = this.#c.config.label;
    if (!this.#c.config.enabled) {
      return 0;
    }
    if (!hasScanLabel(label)) {
      log.warn('스캔 라벨(ISSUE_LABEL)이 비어 있어 이슈를 처리하지 않습니다 — 설치 점검에서 고치는 방법을 확인하세요');
      // 라벨로 찾지 않을 뿐, 손으로 시작한 세션은 돌아야 한다: 한도로 큐에 되돌아간 세션·한도로 멈춘 세션은 이 주기가 다시 시작한다
      this.#c.schedule.startNextIfIdle();
      return 0;
    }
    let added = 0;
    for (const path of projects.projects()) {
      if (path.trim() === '') {
        continue;
      }
      try {
        const p = await projects.project(path.trim());
        for (const is of await github.openIssues(p.path, label)) {
          if (sessions.findByIssue(p.path, is.iid) !== null) {
            continue;
          }
          const why = this.#c.untrustedReason(is);
          if (why !== null) {
            const key = `${p.path}#${is.iid}`;
            if (!this.#untrustedLogged.has(key)) {
              this.#untrustedLogged.add(key); // 스캔 주기마다 같은 줄이 반복되지 않게 이슈당 한 번
              log.warn(`이슈 ${key} 는 처리하지 않습니다: ${why}`);
            }
            continue;
          }
          const s = sessions.insertIgnore(newSession(p, is));
          if (s !== null) {
            added++;
            events.emit(s.id, INFO, `라벨 '${label}' 스캔으로 큐 추가`);
            notifier.sendSelf(`${PFX}큐 추가: ${sessionRef(s)} — ${is.title}\n${is.webUrl}`);
          }
        }
      } catch (e) {
        log.warn(`GitHub 이슈 스캔 실패 project=${path}: ${errorText(e)}`);
      }
    }
    if (added > 0) {
      log.info(`이슈 스캔 — ${added}건 큐 추가`);
    }
    this.#c.schedule.startNextIfIdle();
    return added;
  }

  /** 메신저의 이슈 고르기: 대상 프로젝트의 열린 이슈 최근 `limit` 건. 대상 프로젝트가 아니면 빈 목록. 조회 실패는 예외. */
  async openIssuesForPick(project: string, limit: number): Promise<Issue[]> {
    return this.#c.d.projects.projects().includes(project) ? this.#c.d.github.recentOpenIssues(project, limit) : [];
  }

  /**
   * 에이전트 화면 「이슈 목록」: 대상 프로젝트(또는 내 저장소)의 열린 이슈(최근 갱신 순 50건)와 이슈마다의 세션 상태.
   * 화면이 창을 열 때만 부른다(주기 호출 없음).
   */
  async openIssueList(project: string | null): Promise<OpenIssueList> {
    if (!this.#c.config.enabled) {
      return { ok: false, result: DISABLED };
    }
    const loc = await this.#locate(project);
    if (loc.failure !== null) {
      return { ok: false, result: loc.failure };
    }
    try {
      // 대상이면 기억해 둔 저장소 정보로 정규 경로를, 아니면 내 저장소 목록의 경로를 그대로 쓴다(저장소 정보를 기억하지 않는다)
      const path = loc.target ? (await this.#c.d.projects.project(loc.path)).path : loc.path;
      const issues: OpenIssueItem[] = [];
      for (const is of await this.#c.d.github.recentOpenIssues(path, 50)) {
        const item: Writable<OpenIssueItem> = { iid: is.iid, title: is.title, labels: is.labels, author: is.author, webUrl: is.webUrl };
        const blocked = this.#c.untrustedReason(is);
        if (blocked !== null) {
          item.blocked = blocked;
        }
        const s = this.#c.d.sessions.findByIssue(path, is.iid);
        if (s !== null) {
          item.sessionId = s.id;
          item.state = s.state;
          item.active = isActive(s);
        }
        issues.push(item);
      }
      return { ok: true, project: path, target: loc.target, archived: loc.archived, label: this.#c.config.label, issues };
    } catch (e) {
      log.warn(`GitHub 이슈 목록 조회 실패 project=${loc.path}: ${errorText(e)}`);
      return { ok: false, result: `이슈 목록 조회 실패: ${messageOf(e)}` };
    }
  }

  /**
   * `project` 가 대상 프로젝트면 그 경로, 아니면 내 저장소 목록(60초 캐시)에서 찾은 정규 경로. 둘 다 아니거나 목록을 못 읽으면 failure.
   * 목록에 없는 저장소(다른 사람·조직)는 여기서 끊어 GitHub 이슈 조회를 하지 않는다.
   */
  async #locate(project: string | null): Promise<Located> {
    const p = (project ?? '').trim();
    const resolved = this.#c.d.projects.resolveProject(p);
    if (resolved !== null) {
      return { path: resolved, target: true, archived: false, failure: null };
    }
    if (!validRepoPath(p)) {
      return {
        path: null,
        target: false,
        archived: false,
        failure: `대상 프로젝트에서 '${p}' 를 찾지 못했습니다. 저장소는 owner/repo 형식이어야 합니다.`,
      };
    }
    const own: OwnRepo = await this.#c.d.projects.findOwnRepo(p);
    if (!own.found) {
      return { path: null, target: false, archived: false, failure: own.failure };
    }
    return { path: own.path, target: false, archived: own.archived, failure: null };
  }

  /**
   * 에이전트 화면 「이슈 목록」의 시작·다시 시작. 순서: ① 대상/내 저장소 판정 ② 보관 저장소 거부(대상이 아닐 때)
   * ③ 이슈 조회(없음·닫힘·PR)·신뢰 작성자·진행 중 세션 확인 — 여기까지 실패하면 대상 목록을 바꾸지 않는다 ④ 대상이 아니면 추가
   * ⑤ 수동 시작. 추가 뒤 스캔은 ⑤가 끝난 다음에 건다: 스캔이 먼저 같은 이슈를 집으면 ⑤가 「이미 진행 중」으로 실패하므로
   * 추가(스캔 보류) → 수동 시작 → 스캔 순서로 하고, 스캔은 세션이 이미 있으면 건너뛴다.
   */
  async startIssue(project: string | null, number: number): Promise<StartIssueResult> {
    const out: Writable<StartIssueResult> = { ok: false, added: false, result: '' };
    out.result = await this.#checkAndStart(project, number, out);
    return out;
  }

  async #checkAndStart(project: string | null, number: number, out: Writable<StartIssueResult>): Promise<string> {
    if (!this.#c.config.enabled) {
      return DISABLED;
    }
    if (!Number.isInteger(number) || number <= 0) {
      return '이슈 번호는 양의 정수여야 합니다.';
    }
    const loc = await this.#locate(project);
    if (loc.failure !== null) {
      return loc.failure;
    }
    if (!loc.target && loc.archived) {
      return `${loc.path} 는 보관(archived)된 저장소라 대상 프로젝트로 추가하지 않습니다.`;
    }
    const ref = `${loc.path}#${number}`;
    let is: Issue;
    try {
      is = await this.#c.d.github.issue(loc.path, number);
    } catch (e) {
      log.warn(`GitHub 이슈 조회 실패 ref=${ref}: ${errorText(e)}`);
      return `이슈 조회 실패: ${messageOf(e)}`;
    }
    const why = this.#rejectionReason(loc.path, ref, is);
    if (why !== null) {
      return why;
    }
    let added = false;
    if (!loc.target) {
      const ar: AddResult = await this.#c.d.projects.addProjectChecked(loc.path, false);
      if (!ar.present) {
        return ar.message;
      }
      added = ar.added;
    }
    return this.#startAfterAdd(loc.path, is, ref, added, out);
  }

  /** ③의 이슈 단위 검사: 닫힘·신뢰 작성자·진행 중 세션. 통과하면 null. */
  #rejectionReason(path: string, ref: string, is: Issue): string | null {
    if (isClosed(is)) {
      return `${ref} 는 닫힌 이슈입니다.`;
    }
    const untrusted = this.#c.untrustedReason(is);
    if (untrusted !== null) {
      return `${ref} 는 처리하지 않습니다: ${untrusted}`;
    }
    const existing = this.#c.d.sessions.findByIssue(path, is.iid);
    if (existing !== null && isActive(existing)) {
      return `${sessionRef(existing)} 는 이미 진행 중입니다 (상태 ${existing.state}).`;
    }
    return null;
  }

  /** ⑤ 수동 시작과 그 뒤의 스캔. 추가(added)는 시작이 실패해도 남으므로 문구로 알린다. */
  async #startAfterAdd(path: string, is: Issue, ref: string, added: boolean, out: Writable<StartIssueResult>): Promise<string> {
    out.added = added;
    out.ref = ref;
    const addedNote = added ? `${path} 를 대상 프로젝트에 추가했습니다. ` : '';
    try {
      const queued = this.#c.d.sessions.findByIssue(path, is.iid);
      if (queued !== null && queued.state === NEW) {
        // ④~⑤ 사이에 주기 스캔이 같은 이슈를 먼저 큐에 넣었다 — 뜻한 결과이므로 성공으로 알린다
        out.ok = true;
        return `${addedNote}${ref} 는 이미 큐에 있습니다.`;
      }
      const r = this.#enqueueManual(await this.#c.d.projects.project(path), is, ref);
      out.ok = r.ok;
      return addedNote + r.message;
    } catch (e) {
      log.warn(`이슈 시작 실패 ref=${ref}: ${errorText(e)}`);
      return `${added ? `${path} 는 대상 프로젝트에 추가했지만 ` : ''}시작하지 못했습니다: ${messageOf(e)}`;
    } finally {
      if (added) {
        this.#c.queue.submit(() => this.scan().then(() => {}));
      }
    }
  }

  /**
   * 화면에서 GitHub 이슈를 등록한다. 대상 프로젝트에 등록된 저장소만 받는다.
   * `start` 면 스캔 라벨을 붙여 만들고 곧바로 큐에 넣는다(스캔 주기를 기다리지 않는다).
   */
  async createIssue(project: string | null, title: string | null, description: string | null, start: boolean): Promise<CreateIssueResult> {
    if (!this.#c.config.enabled) {
      return { ok: false, result: DISABLED };
    }
    const t = (title ?? '').trim();
    if (t === '' || t.length > 255) {
      return { ok: false, result: t === '' ? '제목을 입력해 주세요.' : '제목은 255자까지입니다.' };
    }
    const { projects, github } = this.#c.d;
    const resolved = projects.resolveProject((project ?? '').trim());
    if (resolved === null) {
      return { ok: false, result: `대상 프로젝트에서 '${project}' 를 찾지 못했습니다: [${projects.projects().join(', ')}]` };
    }
    try {
      const p = await projects.project(resolved);
      const is = await github.createIssue(p.path, t, (description ?? '').trim(), start ? this.#c.config.label : null);
      const ref = `${p.path}#${is.iid}`;
      const result = start
        ? `이슈를 등록했습니다. ${await this.startManual(ref)}`
        : `${ref} 이슈를 등록했습니다(라벨 없음 — 에이전트는 시작하지 않습니다).`;
      return { ok: true, ref, url: is.webUrl, result };
    } catch (e) {
      log.warn(`GitHub 이슈 등록 실패 project=${resolved}: ${errorText(e)}`);
      return { ok: false, result: `이슈 등록 실패: ${messageOf(e)}` };
    }
  }

  async startManual(spec: string): Promise<string> {
    const parsed = parseIssueSpec(spec);
    if (parsed === null) {
      return `이슈를 인식하지 못했습니다. 형식: owner/repo#123 또는 이슈 URL\n${HELP}`;
    }
    const { projects, github } = this.#c.d;
    const resolved = projects.resolveProject(parsed.path);
    if (resolved === null) {
      return (
        `대상 프로젝트에서 '${parsed.path}' 를 찾지 못했습니다: [${projects.projects().join(', ')}]` +
        '\n추가: 이슈 프로젝트 추가 owner/repo (또는 관리 페이지)'
      );
    }
    try {
      const p = await projects.project(resolved);
      const is = await github.issue(p.path, parsed.number);
      const why = this.#c.untrustedReason(is);
      if (why !== null) {
        return `${p.path}#${parsed.number} 는 처리하지 않습니다: ${why}`;
      }
      return this.#enqueueManual(p, is, spec.trim()).message;
    } catch (e) {
      return `이슈 조회 실패: ${messageOf(e)}`;
    }
  }

  /**
   * 이미 검사를 통과한 이슈를 큐에 넣는다. 끝난 세션이 있으면 처음부터 다시(NEW), 진행 중이면 거부, 없으면 새로 만든다.
   * 메신저의 `이슈 owner/repo#n` 명령과 화면의 시작이 함께 쓴다.
   */
  #enqueueManual(p: Project, is: Issue, spec: string): StartResult {
    const { sessions, events } = this.#c.d;
    const existing = sessions.findByIssue(p.path, is.iid);
    if (existing !== null) {
      if (isActive(existing)) {
        return { ok: false, message: `${sessionRef(existing)} 는 이미 진행 중입니다 (상태 ${existing.state}).` };
      }
      // 끝난 세션을 다시 시작: 끝난 상태일 때만 바꾸는 조건부 쓰기(겹친 요청·그 사이 시작된 세션을 덮어쓰지 않는다)
      const from = existing.state;
      if (!sessions.restartIfFinished(existing.id, is.title)) {
        return { ok: false, message: `${sessionRef(existing)} 는 이미 진행 중입니다 (다른 요청이 먼저 시작했습니다).` };
      }
      events.clear(existing.id);
      events.emit(existing.id, INFO, `수동 재시작 (이슈 ${spec})`);
      events.emit(existing.id, STATE, `${from} → ${NEW}`, NEW);
    } else {
      const created = sessions.insertIgnore(newSession(p, is));
      if (created !== null) {
        events.emit(created.id, INFO, `수동 시작 (이슈 ${spec})`);
      }
    }
    this.#c.queue.submit(() => this.#c.schedule.startNextIfIdle());
    const active = this.#c.activeCount();
    return {
      ok: true,
      message:
        `${p.path}#${is.iid} (${is.title}) 를 큐에 넣었습니다.` +
        (active >= this.#c.concurrency
          ? ` 현재 ${active}건 진행 중(동시 ${this.#c.concurrency}건)이라 자리가 나면 시작합니다.`
          : ' 곧 분석을 시작합니다.'),
    };
  }
}

function newSession(p: Project, is: Issue) {
  return {
    projectPath: p.path,
    issueNumber: is.iid,
    issueTitle: is.title,
    issueUrl: is.webUrl,
    defaultBranch: p.defaultBranch,
    state: NEW,
  };
}

function validRepoPath(p: string): boolean {
  try {
    ownerRepo(p);
    return true;
  } catch {
    return false;
  }
}
