import type { Settings } from '../setting/settings.ts';
import { GitHubError, ownerRepo } from './github-shared.ts';

/** 대상 프로젝트 목록의 저장(`bot_setting.projects`)과 부품이 함께 쓰는 작은 함수. */

/** 저장소 정보(기본 브랜치 등) 기억 시간. 지나면 다시 읽는다 — 다시 읽기가 실패하면 지난 값을 쓴다. */
export const PROJECT_CACHE_MS = 600_000;

/** `bot_setting` 키. 이름과 저장 형식(쉼표로 이은 `owner/repo`)은 Java `SettingService` 와 같다. */
const KEY_PROJECTS = 'projects';

/** 옛 이름 — 기존 DB 에 남은 값을 새 키로 이어받는 데만 쓴다. */
const LEGACY_KEY_PROJECTS = 'gitlab_projects';

/**
 * 대상 프로젝트(`owner/repo`) 목록. 저장된 값이 있으면 그것을(빈 글이면 빈 목록), 없으면 `ISSUE_PROJECTS` 를 쓴다.
 * 새 키가 없고 옛 키(`gitlab_projects`) 값이 있으면 새 키로 옮겨 저장한다(한 번뿐, 옛 행은 지우지 않는다).
 * 돌려주는 배열은 부른 쪽이 고쳐도 된다(매번 새로 만든다).
 */
export function readIssueProjects(settings: Pick<Settings, 'get' | 'set'>, fallback: readonly string[]): string[] {
  let value = settings.get(KEY_PROJECTS);
  if (value === null) {
    const legacy = settings.get(LEGACY_KEY_PROJECTS);
    if (legacy !== null) {
      settings.set(KEY_PROJECTS, legacy);
      value = legacy;
    }
  }
  return distinctTrimmed(value === null ? fallback : value.split(','));
}

/** 대상 프로젝트 목록 저장(앞뒤 공백·빈 항목·중복을 빼고 쉼표로 잇는다). 빈 목록은 빈 글로 남아 `ISSUE_PROJECTS` 로 돌아가지 않는다. */
export function writeIssueProjects(settings: Pick<Settings, 'set'>, paths: readonly string[]): void {
  settings.set(KEY_PROJECTS, distinctTrimmed(paths).join(','));
}

function distinctTrimmed(items: readonly string[]): string[] {
  const out = new Set<string>();
  for (const item of items) {
    const t = item.trim();
    if (t !== '') {
      out.add(t);
    }
  }
  return [...out];
}

/**
 * 비동기 작업을 한 줄로 세운다: 앞의 것이 끝난(성공이든 실패든) 뒤에 다음 것을 시작한다.
 * 줄 안의 작업이 같은 줄에 다시 서면 끝나지 않으니(다시 들어갈 수 없다) 줄 안에서는 줄에 서는 메서드를 부르지 않는다.
 */
export function serializer(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return (task) => {
    const run = tail.then(task);
    tail = run.catch(() => undefined);
    return run;
  };
}

export function repoReason(e: GitHubError): string {
  switch (e.kind) {
    case 'UNAUTHORIZED':
      return 'GitHub 토큰이 유효하지 않거나 만료됐습니다.';
    case 'NOT_ACCESSIBLE':
    case 'RATE_LIMITED':
      return `권한이 부족하거나 호출 한도를 넘었습니다: ${e.message}`;
    default:
      return `GitHub 저장소 목록을 가져오지 못했습니다: ${e.message}`;
  }
}

export function validPath(p: string): boolean {
  try {
    ownerRepo(p);
    return true;
  } catch {
    return false;
  }
}

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
