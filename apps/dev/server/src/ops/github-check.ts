import { apiUrlPolicy, type GitHubConfig } from '../config/github.ts';
import type { IssueConfig } from '../config/issue.ts';
import type { GitHubClient } from '../issue/github-client.ts';
import type { Probe } from '../issue/github-repos.ts';
import { type Check, check, Severity } from './check.ts';

/**
 * 설치 점검의 GitHub 항목(Java `GitHubCheck` 와 같은 순서·문구): 켜짐 → 라벨 → 토큰 유무 → API 주소 → 토큰 유효(401)
 * → 대상 저장소별 읽기 접근 → (PR 뒤 자동화를 켰으면) CI 읽기 권한 → 토큰 만료일. 호출은 설치 점검의 60초 캐시 안에서만 일어난다.
 * 쓰기 권한은 푸시만 본다(`pushAccess`, 아무것도 쓰지 않는다). PR 과 코멘트 쓰기는 조회로 알 수 없다.
 * **토큰 값·Authorization 헤더는 결과에 싣지 않는다**(실패 글은 클라이언트가 토큰을 가린 상태 코드와 GitHub 오류 문구뿐).
 */

/** 토큰 만료가 이 일수 이하로 남으면 warn(90일 토큰의 마지막 2주 — Java 와 같다). */
export const TOKEN_EXPIRY_WARN_DAYS = 14;

const KEY = 'github';
const NAME = 'GitHub';
const DAY_MS = 86_400_000;

const TOKEN_HOWTO =
  'GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens에서 발급하세요' +
  '(Resource owner는 대상 저장소의 소유자(개인 계정 또는 조직), 저장소 선택은 "All repositories". 권한은 Contents·Issues·Pull requests 읽기/쓰기 + Metadata 읽기' +
  '(PR 뒤 자동화를 켜면 Actions·Commit statuses 읽기도 — 체크 실행을 읽는 Checks 권한은 fine-grained 토큰에 없습니다: 이 토큰으로 읽히는지는 설치 점검이 알려 줍니다. 현황의 배포와 점검은 Actions·Deployments·Dependabot alerts 읽기를 씁니다), ' +
  '만료 90일 안팎). 발급한 값은 설정 → GitHub 연결에 붙여 넣습니다. 이 PC의 설정 파일(.env)에만 저장됩니다.';
const REISSUE = `토큰을 다시 발급해 설정 → GitHub 연결에서 교체하세요. ${TOKEN_HOWTO}`;
const REPO_HINT =
  '토큰의 저장소 선택이 "All repositories"인지, Resource owner가 저장소의 소유자인지 확인하세요. 조직 저장소는 조직 관리자가 토큰을 승인해야 할 수 있습니다. ' +
  '개인 저장소와 조직 저장소를 함께 쓰려면 classic 토큰(repo 범위)이 필요합니다.';

/** 점검이 쓰는 GitHub 호출(조립에서는 `GitHubClient`). 모두 예외를 던지지 않는다. */
export type GitHubProbe = Pick<GitHubClient, 'probe' | 'probeRepo' | 'pushAccess'>;

/** 점검 선택. `prAutomation`: PR 뒤 자동화가 켜져 있으면 CI 읽기 권한도 본다. */
export interface GitHubCheckOptions {
  readonly prAutomation: boolean;
}

/**
 * 설정과 대상 저장소 목록으로 GitHub 항목을 만든다. `projects` 는 화면에서 고른 대상(`IssueProjects.projects()`).
 * 고치는 방법은 같은 글을 두 번 싣지 않는다(Java 는 401 저장소마다 재발급 안내를 되풀이했다).
 */
export async function githubCheck(
  issue: Pick<IssueConfig, 'enabled' | 'label'>,
  github: GitHubConfig,
  client: GitHubProbe,
  projects: readonly string[],
  now: Date,
  options: GitHubCheckOptions = { prAutomation: false },
): Promise<Check> {
  if (!issue.enabled) {
    return check(
      KEY,
      NAME,
      'warn',
      '비활성 — 이슈 에이전트와 조사를 쓸 수 없습니다',
      `설정 → GitHub 연결에서 토큰을 연결하고 이슈 에이전트를 활성화하세요. ${TOKEN_HOWTO}`,
    );
  }
  if (issue.label.trim() === '') {
    return check(
      KEY,
      NAME,
      'fail',
      '처리할 이슈 라벨이 비어 있어 스캔하지 않습니다 (ISSUE_LABEL)',
      '.env의 ISSUE_LABEL에 라벨 이름(예: ai-fix)을 넣고 재시작하세요. 라벨이 없으면 열린 이슈 전부가 대상이 되므로 에이전트는 아무것도 처리하지 않습니다.',
    );
  }
  if (github.token === null) {
    return check(KEY, NAME, 'fail', '토큰이 없습니다', TOKEN_HOWTO);
  }
  const detail: string[] = [];
  const hints = new Hints();
  const sev = new Severity();
  const policy = apiUrlPolicy(github);
  if (policy === 'INSECURE') {
    return check(
      KEY,
      NAME,
      'fail',
      'GitHub API 주소가 https가 아닙니다 (GITHUB_API_URL) — 토큰을 보내지 않습니다',
      '.env의 GITHUB_API_URL을 https:// 주소로 수정하거나(기본값은 비워 두기) 삭제한 뒤 재시작하세요.',
    );
  }
  if (policy === 'LOCAL_HTTP') {
    detail.push('API 주소가 로컬 http 입니다(시험용)');
    hints.add('운영에서는 GITHUB_API_URL을 https 주소로 두세요.');
    sev.warn();
  }

  const user = await client.probe('/user');
  if (!user.ok && user.kind === 'UNAUTHORIZED') {
    return check(KEY, NAME, 'fail', `토큰이 무효이거나 만료됐습니다 (${user.message})`, REISSUE);
  }
  if (!user.ok && user.kind === 'RATE_LIMITED') {
    return check(KEY, NAME, 'warn', `응답 한도에 걸렸습니다 (${user.message})`, '잠시 뒤 다시 점검하세요(한도는 시간이 지나면 풀립니다).');
  }
  if (!user.ok && user.kind !== 'NOT_ACCESSIBLE') {
    return check(KEY, NAME, 'fail', `GitHub 접속 실패: ${user.message}`, '네트워크와 .env의 GITHUB_API_URL을 확인하세요.');
  }
  let expiry = user.ok ? user.tokenExpiration : null;
  let pushable = false;

  if (projects.length === 0) {
    detail.push('대상 저장소 없음');
    hints.add('설정의 「대상 프로젝트」에서 owner/repo를 추가하세요.');
    sev.warn();
  } else {
    const read = await probeRepos(client, projects, detail, hints, sev, expiry);
    expiry = read.expiry;
    pushable = await pushAccess(client, read.readable, detail, hints, sev);
    if (options.prAutomation && read.readable.length > 0) {
      await ciPermissions(client, read.readable[0]!, detail, hints, sev);
    }
  }
  expiryNote(expiry, now, detail, hints, sev);
  if (sev.clean) {
    detail.push(
      pushable
        ? '읽기와 푸시 확인됨 — PR과 코멘트 쓰기는 첫 이슈로 확인하세요'
        : '읽기 확인됨 — 쓰기(푸시·PR·코멘트)는 첫 이슈로 확인하세요',
    );
  }
  return check(KEY, NAME, sev.status, detail.join(' · '), hints.text());
}

/**
 * 저장소별 읽기 접근 확인. 성공이 아닌 것을 이름과 함께 모은다. 만료 헤더를 아직 못 읽었으면 응답에서 읽어 돌려주고,
 * 읽기에 성공한 저장소(`readable` — 푸시와 CI 권한을 볼 곳)도 돌려준다.
 */
async function probeRepos(
  client: GitHubProbe,
  projects: readonly string[],
  detail: string[],
  hints: Hints,
  sev: Severity,
  expiryIn: string | null,
): Promise<{ readonly expiry: string | null; readonly readable: readonly string[] }> {
  let expiry = expiryIn;
  const readable: string[] = [];
  const inaccessible: string[] = [];
  const other: string[] = [];
  let rateLimited = false;
  // 하나씩 차례로 — 한도에 걸리면 나머지를 부르지 않는다
  for (const repo of projects) {
    const p: Probe = await client.probeRepo(repo);
    if (expiry === null && p.tokenExpiration !== null) {
      expiry = p.tokenExpiration;
    }
    if (p.ok) {
      readable.push(repo);
    } else if (p.kind === 'RATE_LIMITED') {
      rateLimited = true;
      break;
    } else if (p.kind === 'UNAUTHORIZED') {
      other.push(`${repo} (${p.message})`);
      hints.add(REISSUE);
    } else if (p.kind === 'NOT_ACCESSIBLE') {
      inaccessible.push(repo);
    } else {
      other.push(`${repo} (${p.message})`);
    }
  }
  if (inaccessible.length > 0) {
    detail.push(`접근 불가 저장소: ${inaccessible.join(', ')}`);
    hints.add(REPO_HINT);
    sev.fail();
  }
  if (other.length > 0) {
    detail.push(`조회 실패: ${other.join(', ')}`);
    sev.fail();
  }
  if (rateLimited) {
    detail.push('응답 한도에 걸려 일부 저장소를 확인하지 못했습니다');
    hints.add('잠시 뒤 다시 점검하세요.');
    sev.warn();
  }
  if (readable.length > 0) {
    detail.unshift(`대상 저장소 ${readable.length}/${projects.length}개 읽기 가능`);
  }
  return { expiry, readable };
}

const PUSH_HINT =
  '토큰의 저장소 권한에서 Contents·Issues·Pull requests를 모두 Read and write로 바꾸세요. ' +
  '권한만 바꾸면 토큰 값은 그대로라 다시 넣지 않아도 됩니다. 보관된 저장소에는 푸시할 수 없습니다.';

/** 읽히는 저장소에 푸시할 수 있는지 본다. 없으면 이슈를 다 고친 뒤 푸시에서 막힌다. 모두 된다고 확인했을 때만 참. */
async function pushAccess(client: GitHubProbe, repos: readonly string[], detail: string[], hints: Hints, sev: Severity): Promise<boolean> {
  const denied: string[] = [];
  let all = repos.length > 0;
  for (const repo of repos) {
    const access = await client.pushAccess(repo);
    all &&= access === 'ok';
    if (access === 'denied') {
      denied.push(repo);
    }
  }
  if (denied.length > 0) {
    detail.push(`푸시 권한 없음: ${denied.join(', ')}`);
    hints.add(PUSH_HINT);
    sev.fail();
  }
  return all;
}

/**
 * PR 뒤 자동화가 읽는 CI 정보의 권한(§9-5). 한 저장소에서만 본다(설치 점검 60초 캐시 안).
 * `grantable`: fine-grained 토큰에서 고를 수 있는 권한인가 — GitHub 문서의 fine-grained 권한 목록에 「Checks」 는 없다
 * (check-runs·check-suites 주소도 fine-grained 토큰이 쓸 수 있는 목록에 없다). 고를 수 없는 것을 「더하세요」로 안내하지 않는다.
 */
const CI_PROBES: readonly { readonly name: string; readonly grantable: boolean; readonly path: (o: string, r: string) => string }[] = [
  { name: 'Actions', grantable: true, path: (o, r) => `/repos/${o}/${r}/actions/workflows?per_page=1` },
  { name: 'Commit statuses', grantable: true, path: (o, r) => `/repos/${o}/${r}/commits/HEAD/status` },
  { name: 'Checks', grantable: false, path: (o, r) => `/repos/${o}/${r}/commits/HEAD/check-runs?per_page=1` },
];

const CI_PERMISSION_HINT =
  'PR 뒤 자동화는 CI 결과를 읽어야 합니다. 토큰 권한에 괄호 안의 권한(읽기)을 추가하세요 — 없으면 CI 결과나 실패 로그를 읽지 못할 수 있습니다.';
const CHECKS_HINT =
  'fine-grained 토큰에는 Checks 권한이 없어 추가할 수 없습니다(GitHub 문서 기준). 이런 토큰으로는 비공개 저장소의 체크 실행이 읽히지 않을 수 있고, ' +
  '그러면 PR의 CI 결과를 읽지 못한 것으로 보고 세션을 사람에게 넘깁니다. classic 토큰(repo 범위)은 체크 실행을 읽습니다.';

/**
 * CI 읽기 권한: 403·404 면 읽지 못하는 것으로 본다(warn). 더할 수 있는 권한(Actions·Commit statuses)은
 * `X-Accepted-GitHub-Permissions` 머리글의 권한 이름을 괄호에 달아 「더하세요」로, 체크 실행(Checks)은 더할 권한이 없으므로
 * 읽지 못한다는 사실과 실제 선택지(classic 토큰)만 알린다. 한도·연결 실패는 권한 부족으로 치지 않는다(다음 점검이 다시 본다).
 */
async function ciPermissions(client: GitHubProbe, repo: string, detail: string[], hints: Hints, sev: Severity): Promise<void> {
  const [o, r] = repo.split('/').map(encodeURIComponent) as [string, string];
  const missing: string[] = [];
  const unreadable: string[] = [];
  for (const p of CI_PROBES) {
    const res = await client.probe(p.path(o, r));
    if (res.ok || (res.status !== 403 && res.status !== 404)) {
      continue;
    }
    if (p.grantable) {
      missing.push(`${p.name}${res.acceptedPermissions ? `(${res.acceptedPermissions})` : ''}`);
    } else {
      unreadable.push(p.name);
    }
  }
  if (missing.length === 0 && unreadable.length === 0) {
    detail.push('CI 읽기 권한 확인됨(Actions · Commit statuses · Checks)');
    return;
  }
  if (missing.length > 0) {
    detail.push(`CI 읽기 권한 부족: ${missing.join(' · ')}`);
    hints.add(CI_PERMISSION_HINT);
  }
  if (unreadable.length > 0) {
    detail.push(`이 토큰으로 체크 실행을 읽지 못함(${unreadable.join(' · ')})`);
    hints.add(CHECKS_HINT);
  }
  sev.warn();
}

function expiryNote(header: string | null, now: Date, detail: string[], hints: Hints, sev: Severity): void {
  if (header === null || header.trim() === '') {
    detail.push('토큰 만료일 없음');
    return;
  }
  const exp = parseExpiry(header);
  if (exp === null) {
    detail.push('토큰 만료일을 불러오지 못했습니다');
    hints.add('만료일 헤더 형식을 해석하지 못했습니다 — GitHub 토큰 설정 화면에서 만료일을 직접 확인하세요.');
    sev.warn();
    return;
  }
  const left = exp.getTime() - now.getTime();
  // Java Duration.toDays 와 같이 0 쪽으로 버린다(14일 1시간 → 14일)
  const days = Math.trunc(left / DAY_MS);
  const date = exp.toISOString().slice(0, 10);
  if (left < 0) {
    detail.push(`토큰이 만료되었습니다(만료일 ${date})`);
    hints.add(REISSUE);
    sev.fail();
  } else if (days <= TOKEN_EXPIRY_WARN_DAYS) {
    detail.push(`토큰 만료 임박: ${date} (남은 ${days}일)`);
    hints.add(`만료 전에 토큰을 재발급해 설정 → GitHub 연결에서 교체하세요. ${TOKEN_HOWTO}`);
    sev.warn();
  } else {
    detail.push(`토큰 만료일 ${date} (남은 ${days}일)`);
  }
}

/** GitHub 응답 헤더 `2026-12-31 03:46:04 UTC`(시간대는 UTC·GMT·Z 또는 `+0900`·`+09:00`). */
const HEADER_FORMAT = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) (UTC|GMT|Z|[+-]\d{2}:?\d{2})$/;
/** ISO 형식(`2026-12-31T03:46:04Z`, `…+09:00`, 초·소수 초 생략 가능). */
const ISO_FORMAT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * 토큰 만료일 헤더를 읽는다. 응답 헤더 형식을 먼저, ISO 형식도 받는다. 못 읽으면 null.
 * `Date.parse` 에 맡기지 않는다 — 엉뚱한 글(`1` 등)도 날짜로 읽고, 2월 30일 같은 날짜는 다음 달로 넘겨 버린다.
 * 없는 날짜·시각과 범위 밖의 시간대(`+9999` — Java `OffsetDateTime` 처럼 ±18:00 까지)는 null.
 */
export function parseExpiry(header: string): Date | null {
  const h = header.trim();
  const m = HEADER_FORMAT.exec(h);
  if (m !== null) {
    return fromParts(m[1]!, m[2]!, m[3]!, m[4]!, m[5]!, m[6]!, '', m[7]!);
  }
  const iso = ISO_FORMAT.exec(h);
  if (iso !== null) {
    return fromParts(iso[1]!, iso[2]!, iso[3]!, iso[4]!, iso[5]!, iso[6] ?? '00', iso[7] ?? '', iso[8]!);
  }
  return null;
}

function fromParts(y: string, mo: string, d: string, hh: string, mi: string, ss: string, fraction: string, zone: string): Date | null {
  const offset = offsetMs(zone);
  if (offset === null) {
    return null;
  }
  const utc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mi), Number(ss));
  // 2월 30일·25시 같은 값은 Date.UTC 가 다음 날로 넘겨 버린다 → 다시 글로 만들어 같은지 확인
  if (Number.isNaN(utc) || new Date(utc).toISOString().slice(0, 19) !== `${y}-${mo}-${d}T${hh}:${mi}:${ss}`) {
    return null;
  }
  const millis = fraction === '' ? 0 : Number(fraction.slice(0, 3).padEnd(3, '0'));
  return new Date(utc + millis - offset);
}

/** `UTC`·`GMT`·`Z` → 0, `+0900`·`+09:00` → 9시간. 시 18 초과·분 59 초과는 null. */
function offsetMs(zone: string): number | null {
  if (zone === 'UTC' || zone === 'GMT' || zone === 'Z') {
    return 0;
  }
  const digits = zone.slice(1).replace(':', '');
  const hours = Number(digits.slice(0, 2));
  const minutes = Number(digits.slice(2));
  if (hours > 18 || minutes > 59 || (hours === 18 && minutes > 0)) {
    return null;
  }
  return (zone.startsWith('-') ? -1 : 1) * (hours * 60 + minutes) * 60_000;
}

/** 고치는 방법 모음(넣은 순서, 같은 글은 한 번). */
class Hints {
  readonly #items: string[] = [];

  add(text: string): void {
    if (!this.#items.includes(text)) {
      this.#items.push(text);
    }
  }

  text(): string | null {
    return this.#items.length === 0 ? null : this.#items.join(' ');
  }
}
