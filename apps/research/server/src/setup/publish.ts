import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { SetupPublish } from '../api/setup.ts';
import { type GitOps, parseGithubSlug, sh } from '../harness/git.ts';
import type { GitHost } from '../harness/github.ts';

const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;

/** GitHub 에 올린 상태. 네트워크를 쓰지 않는다(마지막으로 받거나 올린 `origin/main` 을 본다). */
export async function publishState(root: string, git: GitOps): Promise<SetupPublish> {
  const url = await sh(['git', 'remote', 'get-url', 'origin'], root);
  const charter = await sh(['git', 'cat-file', '-e', 'refs/remotes/origin/main:governance/charter.md'], root);
  return {
    // 주소에 토큰이 들 수 있어 저장소 이름만 낸다
    remote: url.code === 0 ? (parseGithubSlug(url.out) ?? 'origin') : null,
    pushed: charter.code === 0,
    uncommitted: (await git.changedFiles(root).catch(() => [])).length,
  };
}

/** main 을 올린다. 원격이 없으면 `name` 으로 비공개 저장소를 만든다. */
export async function publishMain(root: string, name: string, git: GitOps, host: GitHost): Promise<void> {
  try {
    if ((await publishState(root, git)).remote !== null) {
      await git.push(root, 'main');
      return;
    }
    const clean = name.trim();
    if (!REPO_NAME.test(clean) || clean.startsWith('-') || /^\.+$/.test(clean)) {
      throw new InputError('저장소 이름은 영문, 숫자, 하이픈(-), 밑줄(_), 점(.)으로 100자까지 쓸 수 있습니다.');
    }
    await host.createRepo(root, clean);
  } catch (e) {
    throw e instanceof InputError ? e : new InputError(`GitHub에 올리지 못했습니다. ${(e as Error).message}`);
  }
}
