import { log } from '@forgestead/agent-core/log.ts';

import type { GitHubHttp, Json } from './github-http.ts';
import { isRecord, issueNumber, MAX_PER_PAGE, ownerRepo, records, seg, text } from './github-shared.ts';

export interface Issue {
  readonly iid: number;
  readonly title: string;
  readonly description: string;
  readonly webUrl: string;
  readonly labels: readonly string[];
  readonly author: string;
  readonly authorAssociation: string;
  readonly createdAt: string;
  /** `open`·`closed`. 목록 API 는 열린 것만 주므로 단건 조회에서만 뜻이 있다. */
  readonly state: string;
}

/** 이슈·코멘트 작성자로서 신뢰하는 author_association(저장소에 쓰기 관계가 있는 쪽). */
const TRUSTED_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/** author_association 이 저장소 쓰기 관계(OWNER/MEMBER/COLLABORATOR)인지. */
export function isTrustedAssociation(association: string | null | undefined): boolean {
  return association != null && TRUSTED_ASSOCIATIONS.has(association.trim().toUpperCase());
}

export function isClosed(issue: Issue): boolean {
  return issue.state.toLowerCase() === 'closed';
}

/** `owner/repo#12` 표기. */
export function issueRef(projectPath: string, issue: Issue): string {
  return `${projectPath}#${issue.iid}`;
}

/** 이슈 조회, 등록, 코멘트, 닫기. */
export class GitHubIssues {
  readonly #c: GitHubHttp;

  constructor(c: GitHubHttp) {
    this.#c = c;
  }

  /** 라벨이 붙은 열린 이슈(오래된 순, PR 제외, 최대 50건). `label` 이 비면 열린 이슈 전부. */
  async openIssues(repo: string, label: string | null | undefined): Promise<Issue[]> {
    const [o, r] = ownerRepo(repo);
    const lbl = (label ?? '').trim();
    const query = `state=open&sort=created&direction=asc&per_page=${MAX_PER_PAGE}${lbl === '' ? '' : `&labels=${seg(lbl)}`}`;
    return issuesOnly((await this.#c.send('GET', `/repos/${seg(o)}/${seg(r)}/issues?${query}`)).body, 50);
  }

  /** 열린 이슈 최근 갱신 순(라벨 무관, PR 제외, 최대 `limit`≤100건) — 에이전트 화면 「이슈 목록」용. */
  async recentOpenIssues(repo: string, limit: number): Promise<Issue[]> {
    const [o, r] = ownerRepo(repo);
    const arr = (
      await this.#c.send('GET', `/repos/${seg(o)}/${seg(r)}/issues?state=open&sort=updated&direction=desc&per_page=${MAX_PER_PAGE}`)
    ).body;
    return issuesOnly(arr, Math.max(1, Math.min(limit, MAX_PER_PAGE)));
  }

  async issue(repo: string, number: number): Promise<Issue> {
    const [o, r] = ownerRepo(repo);
    const n = (await this.#c.send('GET', `/repos/${seg(o)}/${seg(r)}/issues/${issueNumber(number)}`)).body;
    if (!isRecord(n) || n.number == null) {
      throw new Error(`GitHub 이슈 조회 실패: ${repo}#${number}`);
    }
    if ('pull_request' in n) {
      throw new Error(`${repo}#${number} 는 이슈가 아니라 풀 리퀘스트입니다.`);
    }
    return toIssue(n);
  }

  /** 이슈 등록(화면의 「새 이슈」). `labels` 는 쉼표 구분, 비면 라벨 없이. */
  async createIssue(
    repo: string,
    title: string,
    description: string | null | undefined,
    labels: string | null | undefined,
  ): Promise<Issue> {
    const [o, r] = ownerRepo(repo);
    const body: Json = { title, body: description ?? '' };
    if (labels != null && labels.trim() !== '') {
      body.labels = labels
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s !== '');
    }
    const n = (await this.#c.send('POST', `/repos/${seg(o)}/${seg(r)}/issues`, body)).body;
    if (!isRecord(n) || n.number == null) {
      throw new Error(`GitHub 이슈 등록 실패: ${repo}`);
    }
    log.info(`GitHub 이슈 등록 repo=${repo} number=${Number(n.number)}`);
    return toIssue(n);
  }

  /** 이슈 코멘트 글 목록(`작성자: 본문`) — 분석 맥락으로 쓴다. 신뢰 작성자 확인이 켜져 있으면 OWNER/MEMBER/COLLABORATOR 의 것만. */
  async issueNotes(repo: string, number: number, limit: number): Promise<string[]> {
    const [o, r] = ownerRepo(repo);
    const perPage = Math.max(1, Math.min(limit, MAX_PER_PAGE));
    const arr = (await this.#c.send('GET', `/repos/${seg(o)}/${seg(r)}/issues/${issueNumber(number)}/comments?per_page=${perPage}`)).body;
    const out: string[] = [];
    for (const c of records(arr)) {
      if (this.#c.config.trustedAuthorsOnly && !isTrustedAssociation(text(c, 'author_association', ''))) {
        continue;
      }
      out.push(`${text(c.user, 'login', '?')}: ${text(c, 'body', '')}`);
    }
    return out;
  }

  async comment(repo: string, number: number, body: string): Promise<void> {
    const [o, r] = ownerRepo(repo);
    await this.#c.send('POST', `/repos/${seg(o)}/${seg(r)}/issues/${issueNumber(number)}/comments`, { body });
    log.info(`GitHub 이슈 코멘트 작성 repo=${repo} number=${number}`);
  }

  /** 이슈 닫기(완료로). */
  async closeIssue(repo: string, number: number): Promise<void> {
    const [o, r] = ownerRepo(repo);
    await this.#c.send('PATCH', `/repos/${seg(o)}/${seg(r)}/issues/${issueNumber(number)}`, { state: 'closed', state_reason: 'completed' });
    log.info(`GitHub 이슈 닫음 repo=${repo} number=${number}`);
  }
}

function issuesOnly(arr: unknown, limit: number): Issue[] {
  const out: Issue[] = [];
  for (const n of records(arr)) {
    if ('pull_request' in n) {
      continue; // 이슈 목록 API 는 PR 도 섞어 준다
    }
    out.push(toIssue(n));
    if (out.length >= limit) {
      break;
    }
  }
  return out;
}

function toIssue(n: Json): Issue {
  const labels: string[] = [];
  if (Array.isArray(n.labels)) {
    for (const l of n.labels) {
      labels.push(typeof l === 'string' ? l : text(l, 'name', ''));
    }
  }
  return {
    iid: Number(n.number ?? 0),
    title: text(n, 'title', ''),
    description: text(n, 'body', ''),
    webUrl: text(n, 'html_url', ''),
    labels,
    author: text(n.user, 'login', '?'),
    authorAssociation: text(n, 'author_association', ''),
    createdAt: text(n, 'created_at', ''),
    state: text(n, 'state', 'open'),
  };
}
