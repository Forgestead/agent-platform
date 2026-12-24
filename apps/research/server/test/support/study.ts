import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { LocalGit, sh } from '../../src/harness/git.ts';
import type { ChecksState, GitHost } from '../../src/harness/github.ts';

/** 시험 연구 저장소의 기준 문서(작은 꼴). */
export const STUDY_FILES: Readonly<Record<string, string>> = {
  'governance/charter.md': '# 핵심 주장\n\n## CC 핵심 주장\n- 위상: 핵심\n\n## H2 하위 주장\n- 위상: 하위\n',
  'governance/scope.md': '# 범위\n\n## SC1 본류\n- 분류: 본류\n',
  'governance/evidence.md': '# 근거\n',
  'governance/criteria.md': '# 판정 기준\n',
  'governance/rules.md': '| 번호 | 위치 | 상태 | 제목 |\n|---|---|---|---|\n| R1 | CLAUDE.md | 유효 | 연결 |\n',
  'governance/agents/manager.md': 'Manager 지침\n',
  'docs/notes.md': '# 노트\n',
};

async function must(cmd: string[], cwd: string): Promise<string> {
  const r = await sh(cmd, cwd);
  if (r.code !== 0) {
    throw new Error(`${cmd.join(' ')}: ${r.err || r.out}`);
  }
  return r.out;
}

/**
 * 연구 폴더(`dir`)를 git 저장소로 만들고 맨 저장소(`origin`)에 main 을 올린다. 커밋 이름은 저장소 설정에 둔다
 * (작업 트리도 같은 설정을 쓴다). `hook` 을 주면 `.githooks/pre-commit` 으로 넣는다.
 */
export async function initStudy(
  dir: string,
  origin: string,
  options: { readonly hook?: string; readonly files?: Readonly<Record<string, string>> } = {},
): Promise<void> {
  for (const [path, text] of Object.entries({ ...STUDY_FILES, ...options.files })) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  if (options.hook !== undefined) {
    mkdirSync(join(dir, '.githooks'), { recursive: true });
    writeFileSync(join(dir, '.githooks', 'pre-commit'), options.hook, { mode: 0o755 });
  }
  await must(['git', 'init', '-q', '--bare', '-b', 'main', origin], dir);
  await must(['git', 'init', '-q', '-b', 'main'], dir);
  await must(['git', 'config', 'user.name', 'Study Tester'], dir);
  await must(['git', 'config', 'user.email', 'study@example.invalid'], dir);
  await must(['git', 'config', 'commit.gpgsign', 'false'], dir);
  await must(['git', 'add', '-A'], dir);
  await must(['git', 'commit', '-q', '-m', 'init'], dir);
  await must(['git', 'remote', 'add', 'origin', origin], dir);
  await must(['git', 'push', '-q', 'origin', 'main'], dir);
}

/** 맨 저장소의 브랜치 커밋(없으면 null). */
export async function remoteHead(origin: string, branch: string): Promise<string | null> {
  const r = await sh(['git', 'rev-parse', '--verify', '-q', branch], origin);
  return r.code === 0 ? r.out.trim() : null;
}

/** 원격이 GitHub 가 아니어도 `owner/study` 로 본다(나머지는 진짜 git). */
export class StudyGit extends LocalGit {
  override async remoteSlug(): Promise<string> {
    return 'owner/study';
  }
}

/** 가짜 GitHub: PR 만들기, 검사 상태, 병합을 기록한다. */
export class FakeHost implements GitHost {
  readonly prs: { head: string; title: string; body: string }[] = [];
  readonly merged: number[] = [];
  checksState: ChecksState = 'success';
  /** 주면 병합할 때 이 맨 저장소의 main 을 그 브랜치로 옮긴다. */
  origin: string | null = null;

  async createPr(_slug: string, input: { head: string; base: string; title: string; body: string }) {
    this.prs.push(input);
    const number = this.prs.length;
    return { number, url: `https://github.com/owner/study/pull/${number}` };
  }

  readonly repos: string[] = [];

  async createRepo(_root: string, name: string): Promise<void> {
    this.repos.push(name);
  }

  async checks(): Promise<ChecksState> {
    return this.checksState;
  }

  async merge(_slug: string, prNumber: number): Promise<void> {
    this.merged.push(prNumber);
    const pr = this.prs[prNumber - 1];
    if (this.origin !== null && pr !== undefined) {
      await must(['git', 'update-ref', 'refs/heads/main', `refs/heads/${pr.head}`], this.origin);
    }
  }
}
