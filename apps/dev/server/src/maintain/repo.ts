import { log } from '@forgestead/agent-core/log.ts';

import type { MaintainStatus } from '../api/maintain.ts';
import { GIT_TIMEOUT_MS } from './commands.ts';
import { abbreviate, parseStatus } from './maintain.ts';
import type { MaintainContext, RepoStatus } from './service-context.ts';
import { messageOf } from './service-shared.ts';

const PUSH_TIMEOUT_MS = 90_000;

const STATUS_CACHE_MS = 3000;

/** 이 플랫폼 저장소의 상태 보기와 푸시. */
export class MaintainRepo {
  readonly #c: MaintainContext;

  constructor(c: MaintainContext) {
    this.#c = c;
  }

  /** 창 아래 상태 줄: 브랜치·변경 파일·올리지 않은 커밋. 창이 열려 있을 때만 불린다(3초 캐시). */
  async status(): Promise<MaintainStatus> {
    if (this.#c.repo === null) {
      return { enabled: false, reason: this.#c.reason ?? '' };
    }
    let c = this.#c.statusCache;
    if (c === null || this.#c.now() - this.#c.statusAt > STATUS_CACHE_MS) {
      c = await this.#readStatus(this.#c.repo);
      this.#c.statusCache = c;
      this.#c.statusAt = this.#c.now();
    }
    return { enabled: true, ...c, busy: this.#c.busy() };
  }

  async #readStatus(repo: string): Promise<RepoStatus> {
    const m: { -readonly [K in keyof RepoStatus]: RepoStatus[K] } = {};
    try {
      const st = await this.#c.git(repo, GIT_TIMEOUT_MS, ['status', '--porcelain=v1', '-b']);
      if (st.exit !== 0) {
        m.error = abbreviate(st.err, 300);
        return m;
      }
      const s = parseStatus(st.out);
      m.branch = s.branch;
      m.upstream = s.upstream;
      m.ahead = s.ahead;
      m.behind = s.behind;
      m.dirty = s.files.length;
      m.files = s.files.slice(0, 30);
      const head = await this.#c.git(repo, GIT_TIMEOUT_MS, ['log', '-1', '--format=%h %s']);
      m.head = head.exit === 0 ? head.out.trim() : '';
      if (s.ahead > 0) {
        const un = await this.#c.git(repo, GIT_TIMEOUT_MS, ['log', '--format=%h %s', '@{u}..HEAD']);
        m.unpushed =
          un.exit === 0
            ? un.out
                .trim()
                .split('\n')
                .filter((l) => l !== '')
                .slice(0, 20)
            : [];
      }
    } catch (e) {
      m.error = abbreviate(messageOf(e), 300);
    }
    // 띄운 뒤 프로그램(실행 파일·소스)이 바뀌었으면 다시 띄워야 반영된다 → 창에 「재시작 적용」.
    // 감시자 없이 띄웠으면(bun run dev·실행 파일 직접) 「재시작」이 거부되니 띄우지 않는다
    // 소스로 돌 때는 dev `server/src` 와 공통 코어의 `src` 를 함께 본다(`program.ts`)
    const program = this.#c.program;
    const built = program.builtAt();
    if (built !== null) {
      m.builtAt = Math.round(built);
      m.restartNeeded = this.#c.d.supervised === true && program.changed();
    }
    return m;
  }

  /** 현재 브랜치의 커밋을 origin 으로 올린다(강제 푸시 없음). 세션이 아니라 사람이 버튼으로 부른다. */
  async push(): Promise<{ ok: boolean; result: string }> {
    if (this.#c.repo === null) {
      return { ok: false, result: `플랫폼 관리를 쓸 수 없습니다: ${this.#c.reason}` };
    }
    if (this.#c.busy()) {
      return { ok: false, result: '요청을 처리하는 중입니다. 끝난 뒤 올리세요.' };
    }
    if (this.#c.pushing) {
      return { ok: false, result: '올리는 중입니다.' };
    }
    this.#c.pushing = true;
    try {
      const st = await this.#c.git(this.#c.repo, GIT_TIMEOUT_MS, ['status', '--porcelain=v1', '-b']);
      if (st.exit !== 0) {
        return { ok: false, result: `git status 실패: ${abbreviate(st.err, 300)}` };
      }
      const s = parseStatus(st.out);
      if (s.branch.trim() === '' || s.branch.startsWith('HEAD')) {
        return { ok: false, result: '브랜치에 있지 않습니다(detached HEAD). 터미널에서 확인하세요.' };
      }
      // upstream 이 원격에서 지워졌으면(`[gone]`) ahead 가 0 이어도 올릴 것이 있다 — -u 로 다시 만든다
      if (s.upstream !== null && !s.gone && s.ahead === 0) {
        return { ok: false, result: '올릴 커밋이 없습니다.' };
      }
      const p = await this.#c.git(this.#c.repo, PUSH_TIMEOUT_MS, ['push', '-u', 'origin', s.branch]);
      this.#c.statusAt = 0;
      const text = `${p.err.trim()}\n${p.out.trim()}`.trim();
      if (p.exit !== 0) {
        log.warn(`플랫폼 저장소 푸시 실패(exit=${p.exit}): ${abbreviate(text, 400)}`);
        return { ok: false, result: `푸시 실패: ${abbreviate(text, 600)}` };
      }
      log.info(`플랫폼 저장소 푸시: ${s.branch} (${s.ahead}건)`);
      return { ok: true, result: `${s.branch} 브랜치를 origin 에 올렸습니다${s.ahead > 0 ? ` (커밋 ${s.ahead}건).` : '.'}` };
    } catch (e) {
      return { ok: false, result: `푸시 실패: ${abbreviate(messageOf(e), 400)}` };
    } finally {
      this.#c.pushing = false;
    }
  }
}
