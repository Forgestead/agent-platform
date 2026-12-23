import type { GitExec } from './git-exec.ts';
import { DIFF_SAFE } from './git-hardening.ts';
import { queueKey, requireNoDotSegments, requireSha, truncate } from './git-shared.ts';
import { parseRangeShape, RANGE_BYTES_MAX, type RangeShape } from './range-shape.ts';

/** `filesAt` 이 읽는 파일 수·크기 상한(워크플로 YAML). 파일 수가 넘으면 일부만 읽지 않고 실패한다. */
export const MAX_REF_FILES = 100;

const MAX_REF_FILE_BYTES = 200 * 1024;

/**
 * 읽기: 변경 내용, 범위 diff, 커밋 사이 관계, 어느 커밋의 파일.
 *
 * PR 리뷰의 범위(3.6.0): 기준은 merge-base 의 SHA 로 고정한다 — 리뷰 세션에 넘기는 `<base>...HEAD` 와 같은 범위를 본다.
 * `mergeBase`·`changedSinceNoRenames`·`rangeStat`·`patchId` 는 저장소 차례 안에서 돈다(같은 저장소의 fetch 가 ref 를 옮기는 중에 읽지 않게). 서로 부르지 않는다.
 */
export class GitReads {
  readonly #c: GitExec;

  constructor(c: GitExec) {
    this.#c = c;
  }

  /**
   * 새로 만든(untracked) 파일도 diff 에 보이게 intent-to-add 로 올린다(내용은 스테이징하지 않는다).
   * 없으면 `git diff --stat` 가 수정 파일만 세어 「4 files changed」처럼 적게 센다(실측: 실제 157개).
   */
  async #intentToAdd(dir: string): Promise<void> {
    this.#c.verifyWorktree(dir);
    await this.#c.run(dir, 'add', '-A', '-N').catch(() => undefined);
  }

  async diffStat(dir: string): Promise<string> {
    await this.#intentToAdd(dir);
    return this.#c.run(dir, 'diff', ...DIFF_SAFE, '--stat');
  }

  async diff(dir: string, maxChars: number): Promise<string> {
    await this.#intentToAdd(dir);
    return truncate(await this.#c.run(dir, 'diff', ...DIFF_SAFE), maxChars);
  }

  /** 커밋 하나의 diff(통계 포함). 푸시 뒤에 세션의 변경 내용을 다시 볼 때 쓴다. */
  async show(dir: string, sha: string, maxChars: number): Promise<string> {
    return truncate(await this.#c.run(dir, 'show', ...DIFF_SAFE, '--stat', '-p', '--format=commit %h %s%n', sha), maxChars);
  }

  async hasChanges(dir: string): Promise<boolean> {
    this.#c.verifyWorktree(dir);
    return (await this.#c.run(dir, 'status', '--porcelain')).trim() !== '';
  }

  /** 작업트리에서 바뀐 파일(수정·추가·삭제, 저장소 기준 상대 경로 `/` 구분). 이름이 바뀐 것은 새 이름. */
  async changedFiles(dir: string): Promise<string[]> {
    this.#c.verifyWorktree(dir);
    return this.#c.changed(dir);
  }

  /** 작업트리 HEAD 의 전체 SHA. */
  async headSha(dir: string): Promise<string> {
    this.#c.verifyWorktree(dir);
    return (await this.#c.run(dir, 'rev-parse', 'HEAD')).trim();
  }

  /** PR 이 바꾼 파일(`origin/<base>...HEAD`, 저장소 기준 상대 경로) — 워크플로 paths 거르기용. */
  async changedSince(dir: string, base: string): Promise<string[]> {
    this.#c.verifyWorktree(dir);
    return (await this.#c.run(dir, 'diff', ...DIFF_SAFE, '--name-only', '-z', `origin/${base}...HEAD`, '--'))
      .split('\0')
      .filter((f) => f !== '');
  }

  /** 작업트리 HEAD 와 `ref`(보통 `origin/<기준 브랜치>`)의 merge-base 전체 SHA. 공통 조상이 없으면 예외. */
  async mergeBase(dir: string, ref: string): Promise<string> {
    requireNoDotSegments(ref, '브랜치 이름');
    if (ref.startsWith('-')) {
      throw new Error(`ref 가 아닙니다: ${ref}`);
    }
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      const sha = (await this.#c.run(dir, 'merge-base', 'HEAD', ref)).trim();
      requireSha(sha);
      return sha;
    });
  }

  /**
   * `<base>...HEAD` 에서 바뀐 파일(저장소 기준 상대 경로) — 이름 바꾸기를 찾지 않는다(`--no-renames`): 옮긴 파일은 옛 이름(지움)과
   * 새 이름(더함)이 함께 나온다. 리뷰 설정 파일 가드가 쓴다 — `CLAUDE.md` 를 다른 이름으로 옮긴 PR 이 새 이름만 보여 가드를 지나지 않게.
   */
  async changedSinceNoRenames(dir: string, baseSha: string): Promise<string[]> {
    requireSha(baseSha);
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      const out = await this.#c.run(dir, 'diff', ...DIFF_SAFE, '--no-renames', '--name-only', '-z', `${baseSha}...HEAD`, '--');
      return out
        .split('\0')
        .filter((f) => f !== '')
        .map((f) => f.replaceAll('\\', '/'));
    });
  }

  /** `<base>...HEAD` 의 크기: 더한 줄 + 지운 줄(`--shortstat`). 이진 파일은 0 으로 센다. 변경이 없으면 0. */
  async rangeStat(dir: string, baseSha: string): Promise<number> {
    requireSha(baseSha);
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      const out = await this.#c.run(dir, 'diff', ...DIFF_SAFE, '--shortstat', `${baseSha}...HEAD`, '--');
      const count = (what: string): number => Number(new RegExp(`(\\d+) ${what}`).exec(out)?.[1] ?? 0);
      return count('insertion') + count('deletion');
    });
  }

  /**
   * `<base>...HEAD` diff 의 patch-id(`git patch-id --stable` — 줄 번호·공백 위치와 무관한 변경 내용의 지문). 변경이 없으면 null.
   * 지금은 기록만 한다(같은 변경의 리뷰를 다시 쓰는 것은 다음 판).
   */
  async patchId(dir: string, baseSha: string): Promise<string | null> {
    requireSha(baseSha);
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      const diff = await this.#c.run(dir, 'diff', ...DIFF_SAFE, `${baseSha}...HEAD`, '--');
      if (diff.trim() === '') {
        return null;
      }
      const { code, out, err } = await this.#c.spawn(dir, false, ['patch-id', '--stable'], diff);
      if (code !== 0) {
        throw new Error(`git patch-id 실패(exit=${code}): ${err.trim()}`);
      }
      const id = out.trim().split(/\s+/)[0] ?? '';
      return /^[0-9a-f]{40,64}$/.test(id) ? id : null;
    });
  }

  /** `sha` 가 `ref` 의 조상인가(같으면 참). 기준 브랜치가 되감겼는지 보는 데 쓴다 — 관문이 본 merge-base 가 지금 기준 브랜치에 없으면 거짓. */
  async isAncestor(dir: string, sha: string, ref: string): Promise<boolean> {
    requireSha(sha);
    requireNoDotSegments(ref, '브랜치 이름');
    if (ref.startsWith('-')) {
      throw new Error(`ref 가 아닙니다: ${ref}`);
    }
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      const r = await this.#c.execCode(dir, ['merge-base', '--is-ancestor', sha, ref]);
      if (r.code !== 0 && r.code !== 1) {
        throw new Error(`git merge-base --is-ancestor 실패(exit=${r.code})`);
      }
      return r.code === 0;
    });
  }

  /**
   * `<base>...HEAD` 의 모양(자동 병합 관문의 위험 규칙, 3.7.0): 파일마다 모드(`--raw` — 링크·서브모듈·모드 변경)와 줄 수(`--numstat` —
   * 이진은 `-`), 그리고 범위 diff(`--no-color`)의 바이트 수. 바이트는 `RANGE_BYTES_MAX` 에서 세기를 그치고 null(넘침)로 준다 —
   * 큰 diff 를 메모리에 다 올리지 않는다. 이름 바꾸기는 찾지 않는다(옮긴 파일은 지움 + 더함 — 리뷰 설정 파일 가드와 같은 목록).
   */
  async rangeShape(dir: string, baseSha: string): Promise<RangeShape> {
    requireSha(baseSha);
    return this.#c.serial(queueKey(dir), async () => {
      this.#c.verifyWorktree(dir);
      const range = `${baseSha}...HEAD`;
      const raw = await this.#c.run(dir, 'diff', ...DIFF_SAFE, '--no-renames', '--raw', '-z', range, '--');
      const numstat = await this.#c.run(dir, 'diff', ...DIFF_SAFE, '--no-renames', '--numstat', '-z', range, '--');
      const bytes = await this.#c.countBytes(dir, ['diff', ...DIFF_SAFE, '--no-color', '--no-renames', range, '--'], RANGE_BYTES_MAX);
      return parseRangeShape(raw, numstat, bytes);
    });
  }

  /** 범위 diff(화면 Diff 탭·병합 대기의 diff, `origin/<base>...<head>`, 통계 포함). 기준 clone 에서 부른다. `head` 는 SHA 만 받는다(옵션으로 읽히지 않게). */
  async rangeDiff(dir: string, base: string, head: string, maxChars: number): Promise<string> {
    if (!/^[0-9a-f]{7,40}$/.test(head)) {
      throw new Error(`SHA 가 아닙니다: ${head}`);
    }
    return truncate(await this.#c.run(dir, 'diff', ...DIFF_SAFE, '--stat', '-p', `origin/${base}...${head}`, '--'), maxChars);
  }

  /**
   * ref 의 폴더에 든 YAML(`.yml`·`.yaml`, 바로 아래만) — 워크플로 판정용. 200KB 넘는 파일은 건너뛴다.
   * ref 나 폴더가 없으면 빈 목록. YAML 이 100개(`MAX_REF_FILES`)를 넘거나 그 밖의 실패는 예외(「CI 가 있는지」 판정이 「있음」으로
   * 본다 — 정한 것 (al)): 일부만 돌려주면 읽지 않은 워크플로가 판정에서 빠져 CI 가 있는 PR 을 「CI 없음」으로 읽을 수 있다.
   */
  async filesAt(dir: string, ref: string, folder: string): Promise<{ path: string; text: string }[]> {
    this.#c.verifyWorktree(dir);
    if ((await this.#c.execCode(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{tree}`])).code !== 0) {
      return []; // ref 가 없다(기준 브랜치를 아직 받지 않았다 등)
    }
    const found: { path: string; oid: string; size: number }[] = [];
    // `-l`: 크기를 함께 받아 큰 파일은 읽기 전에 거른다. 항목 = `<mode> <type> <oid> <size>\t<path>`
    for (const entry of (await this.#c.run(dir, 'ls-tree', '-z', '-l', ref, '--', `${folder.replace(/\/+$/, '')}/`)).split('\0')) {
      const tab = entry.indexOf('\t');
      if (tab < 0) {
        continue;
      }
      const [, type, oid, size] = entry.slice(0, tab).split(/\s+/);
      const path = entry.slice(tab + 1);
      if (type === 'blob' && oid !== undefined && /\.ya?ml$/i.test(path)) {
        found.push({ path, oid, size: Number(size) });
      }
    }
    if (found.length > MAX_REF_FILES) {
      // 앞의 것만 읽고 「전부」인 것처럼 돌려주지 않는다 — 읽지 않은 워크플로가 이 PR 에서 도는 것일 수 있다
      throw new Error(`${folder} 의 YAML 이 ${found.length}개라 다 읽지 않습니다(상한 ${MAX_REF_FILES}개)`);
    }
    const out: { path: string; text: string }[] = [];
    for (const f of found) {
      if (f.size > MAX_REF_FILE_BYTES) {
        continue;
      }
      // cat-file 은 textconv·필터를 돌리지 않는다(저장소 설정이 정한 외부 프로그램이 실행되지 않게)
      out.push({ path: f.path, text: await this.#c.run(dir, 'cat-file', 'blob', f.oid) });
    }
    return out;
  }

  /** `paths` 중 ref 에 있는 것(파일·폴더, `paths` 순서). 실패하면 예외. */
  async pathsAt(dir: string, ref: string, paths: readonly string[]): Promise<string[]> {
    this.#c.verifyWorktree(dir);
    if (paths.length === 0) {
      return []; // 경로 없이 부르면 ls-tree 가 맨 위 전체를 보여 준다
    }
    if ((await this.#c.execCode(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{tree}`])).code !== 0) {
      return [];
    }
    const found = new Set((await this.#c.run(dir, 'ls-tree', '-z', '--name-only', ref, '--', ...paths)).split('\0'));
    return paths.filter((p) => found.has(p));
  }

  /**
   * PR head 와 `origin/<base>` 를 합치면 충돌하는지(작업트리를 건드리지 않는다). null = 이 git 이 `merge-tree --write-tree`(2.38+)를 모르거나
   * 다른 까닭으로 판정하지 못함 — 부르는 쪽이 임시 작업트리(`checkTree`)로 본다.
   */
  async mergeTreeConflicts(dir: string, base: string): Promise<boolean | null> {
    this.#c.verifyWorktree(dir);
    const r = await this.#c.execCode(dir, ['merge-tree', '--write-tree', '--name-only', 'HEAD', `origin/${base}`]);
    return r.code === 0 ? false : r.code === 1 ? true : null;
  }
}
