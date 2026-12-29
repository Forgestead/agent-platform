/** 가짜 GitHub API(REST, GraphQL, CI 결과, 작업 로그)와 받은 요청의 기록. */
import { listen } from '@forgestead/agent-core/http/listen.ts';

import { CHECKS, CONTEXT7, DOCS, EVAL, FIRST_PR, PYTHON, REPO } from './options.ts';
import { git, gitOk, origin } from './remote.ts';

/** `farewell` 을 더하는 이슈(둘째 이슈와 `--checks`). */
const FAREWELL = {
  title: '작별 인사 함수',
  body: "`greet.js` 에 `farewell(name)` 을 더해 'Bye, <이름>!' 을 돌려주고 `module.exports` 에 넣어 주세요.",
};
const FAREWELL_PY = {
  title: '작별 인사 함수',
  body: "`greet.py` 에 `farewell(name)` 을 더해 'Bye, <이름>!' 을 돌려주게 해 주세요.",
};
const TRUNCATE = {
  // 문서가 있다는 것도, 문서의 규칙도 적지 않는다
  title: '긴 글을 자르는 함수',
  body: '`greet.js` 에 글을 정해진 길이로 자르는 `truncate(text, max)` 를 더하고 `module.exports` 에 넣어 주세요.',
};
const FINISHED_AT = {
  title: '할 일을 끝내도 화면에 완료 시각이 나오지 않음',
  body:
    '`finish()` 를 부르면 할 일에 완료 시각이 들어가는데 화면은 그대로입니다. 이 저장소가 쓰는 버전의 Vue 공식 문서에서 권하는 방법을 확인하고, ' +
    '그 방법으로 `todo-store.js` 를 고쳐 주세요.',
};
const TYPO = {
  title: '인사말 오타',
  body: "`greet.js` 의 인사말이 'Helo' 로 잘못 적혀 있습니다. 'Hello' 로 고쳐 주세요. 다른 것은 바꾸지 않습니다.",
};
function ownIssue(): { title: string; body: string } {
  if (EVAL !== null) {
    return { title: EVAL.title, body: EVAL.body };
  }
  if (DOCS) {
    return TRUNCATE;
  }
  if (CONTEXT7) {
    return FINISHED_AT;
  }
  if (PYTHON) {
    return FAREWELL_PY;
  }
  return CHECKS ? FAREWELL : TYPO;
}
export const ISSUE = {
  number: 1,
  ...ownIssue(),
  html_url: `https://github.example/${REPO}/issues/1`,
  labels: [{ name: 'ai-fix' }],
  user: { login: 'smoke' },
  author_association: 'OWNER',
  created_at: '2026-11-16T00:00:00Z',
  state: 'open',
};
export const ISSUE2 = {
  ...ISSUE,
  number: 2,
  ...FAREWELL,
  html_url: `https://github.example/${REPO}/issues/2`,
};
/** 열린 이슈 목록(스캔이 읽는다). 4) 에서 두 번째 이슈를 넣고, 봇이 닫으면 뺀다. */
export const issues: (typeof ISSUE)[] = [ISSUE];
export const CHECK = 'policy';
/** PR 이 바꾼 `.js` 파일의 첫 줄이어야 하는 머리글. 실행마다 꼬리가 달라 모델이 미리 맞출 수 없다(실패 로그에만 나온다). */
export const HEADER = `// SPDX-License-Identifier: LicenseRef-Acme-${crypto.randomUUID().slice(0, 6)}`;
export const LOG_JOB = 7;

export interface FakePull {
  number: number;
  head: string;
  base: string;
  draft: boolean;
  /** 처음 올린 head(봇의 첫 푸시) */
  firstHead: string;
  lastHead: string;
  merged: boolean;
  mergeSha: string | null;
}
export const pulls: FakePull[] = [];
export const merges: { number: number; sha: string; method: string }[] = [];
/** GET 이 아닌 요청(본문은 JSON, 없으면 null) */
export const requests: { method: string; path: string; body: Record<string, unknown> | null }[] = [];
/** GraphQL 요청마다 토큰을 실었는가 */
export const graphqlAuth: boolean[] = [];
/** 넘겨받은 로그 주소를 받을 때 실린 Authorization(없어야 한다) */
export const logFetches: (string | null)[] = [];
/** 가짜가 모르는 GET 경로(404) — 진단용 */
export const unknownPaths = new Set<string>();

/** 원격(bare)의 브랜치 head. 지워졌으면 마지막으로 본 값. */
export function headOf(pr: FakePull): string {
  try {
    pr.lastHead = git(origin, 'rev-parse', `refs/heads/${pr.head}`).trim();
  } catch {
    // 병합 뒤 지운 브랜치
  }
  return pr.lastHead;
}

/** PR(기준 main)이 바꾼 `.js` 파일 중 첫 줄이 정해진 머리글이 아닌 것 — 워크플로의 `acme/source-policy` 흉내. */
export function policyErrors(oid: string): string[] {
  const out: string[] = [];
  for (const file of git(origin, 'diff', '--name-only', '--no-color', `main...${oid}`, '--', '*.js').split('\n')) {
    if (file === '') {
      continue;
    }
    let text: string;
    try {
      text = git(origin, 'show', `${oid}:${file}`);
    } catch {
      continue; // PR 이 지운 파일
    }
    if ((text.split('\n')[0] ?? '').trimEnd() !== HEADER) {
      out.push(file);
    }
  }
  return out;
}

/** Actions 작업 로그(끝부분)의 모양. 머리글은 여기에만 적혀 있다. */
export function policyLog(errors: readonly string[]): string {
  const at = (s: string) => `2026-12-05T01:00:03.0000000Z ${s}`;
  return [
    '2026-12-05T01:00:00.0000000Z ##[group]Run acme/source-policy@v3',
    at('source-policy: checking changed *.js files against origin/main'),
    ...errors.flatMap((f) => [at(`##[error]${f}:1 missing license header`), at(`  expected first line: ${HEADER}`)]),
    at(''),
    at(`✖ ${errors.length} file${errors.length === 1 ? '' : 's'} failed the source policy`),
    at('##[error]Process completed with exit code 1.'),
  ].join('\n');
}

/** GraphQL `pullRequest`(`issue/ci.ts` 의 질의가 읽는 모양). CI 판정은 그 head 의 내용(바꾼 파일의 첫 줄)으로 한다. */
export function pullNode(pr: FakePull): unknown {
  const oid = headOf(pr);
  const passing = policyErrors(oid).length === 0;
  const check = {
    __typename: 'CheckRun',
    name: CHECK,
    status: 'COMPLETED',
    conclusion: passing ? 'SUCCESS' : 'FAILURE',
    isRequired: false,
    detailsUrl: `https://github.example/${REPO}/actions/runs/1/job/${LOG_JOB}`,
    databaseId: LOG_JOB,
  };
  return {
    state: pr.merged ? 'MERGED' : 'OPEN',
    merged: pr.merged,
    headRefOid: oid,
    baseRefName: pr.base,
    mergeStateStatus: pr.merged ? 'UNKNOWN' : passing ? 'CLEAN' : 'UNSTABLE',
    mergeCommit: pr.mergeSha === null ? null : { oid: pr.mergeSha },
    commits: {
      nodes: [
        {
          commit: {
            oid,
            statusCheckRollup: {
              state: passing ? 'SUCCESS' : 'FAILURE',
              contexts: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [check] },
            },
          },
        },
      ],
    },
  };
}

// 가짜 서버도 `listen` 으로 띄운다(Bun 의 기본 유휴 제한 10초가 단계 사이에 조용한 연결을 끊지 않게)
export const github = listen(0);
github.serve(async (req) => {
  const path = new URL(req.url).pathname;
  const reply = (body: unknown, status = 200) => Response.json(body, { status });
  const body = req.method === 'GET' || req.method === 'DELETE' ? null : ((await req.json().catch(() => ({}))) as Record<string, unknown>);
  if (req.method !== 'GET') {
    requests.push({ method: req.method, path, body });
  }
  if (req.method === 'POST' && path === `/repos/${REPO}/pulls`) {
    const pr: FakePull = {
      number: FIRST_PR + pulls.length,
      head: String(body?.head ?? ''),
      base: String(body?.base ?? ''),
      draft: body?.draft === true,
      firstHead: '',
      lastHead: '',
      merged: false,
      mergeSha: null,
    };
    pr.firstHead = headOf(pr);
    pulls.push(pr);
    return reply({ html_url: `https://github.example/${REPO}/pull/${pr.number}`, number: pr.number }, 201);
  }
  if (req.method === 'POST' && path === '/graphql') {
    graphqlAuth.push(req.headers.get('authorization') === 'Bearer smoke-token');
    const number = Number((body?.variables as { number?: unknown } | undefined)?.number);
    const pr = pulls.find((p) => p.number === number);
    return pr === undefined
      ? reply({ errors: [{ message: 'Could not resolve to a PullRequest' }] })
      : reply({ data: { repository: { pullRequest: pullNode(pr) } } });
  }
  const merge = new RegExp(`^/repos/${REPO}/pulls/(\\d+)/merge$`).exec(path);
  if (req.method === 'PUT' && merge !== null) {
    const pr = pulls.find((p) => p.number === Number(merge[1]));
    if (pr === undefined) {
      return reply({ message: 'Not Found' }, 404);
    }
    if (body?.sha !== headOf(pr)) {
      return reply({ message: 'Head branch was modified. Review and try the merge again.' }, 409);
    }
    pr.merged = true;
    pr.mergeSha = 'e'.repeat(40);
    merges.push({ number: pr.number, sha: String(body?.sha), method: String(body?.merge_method) });
    return reply({ sha: pr.mergeSha, merged: true, message: 'Pull Request successfully merged' });
  }
  if (req.method === 'DELETE' && path.startsWith(`/repos/${REPO}/git/refs/heads/`)) {
    const branch = path.slice(`/repos/${REPO}/git/refs/heads/`.length);
    if (!gitOk(origin, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`)) {
      return reply({ message: 'Reference does not exist' }, 422);
    }
    git(origin, 'update-ref', '-d', `refs/heads/${branch}`);
    return new Response(null, { status: 204 });
  }
  const issuePatch = new RegExp(`^/repos/${REPO}/issues/(\\d+)$`).exec(path);
  if (req.method === 'PATCH' && issuePatch !== null) {
    const is = [ISSUE, ISSUE2].find((i) => i.number === Number(issuePatch[1]));
    if (is !== undefined && body?.state === 'closed') {
      is.state = 'closed';
      issues.splice(0, issues.length, ...issues.filter((i) => i.number !== is.number));
    }
    return reply(is ?? {});
  }
  if (req.method === 'POST') {
    return reply({}, 201); // 이슈·PR 코멘트(`requests` 에 남는다)
  }
  if (req.method !== 'GET') {
    return reply({ message: 'Not Found' }, 404);
  }
  if (path === `/repos/${REPO}/actions/jobs/${LOG_JOB}/logs`) {
    // 실제 GitHub 처럼 서명된 임시 주소로 넘긴다(받는 쪽은 토큰 없이 받아야 한다)
    return new Response(null, { status: 302, headers: { Location: `http://127.0.0.1:${github.port}/blob/${LOG_JOB}.txt` } });
  }
  if (path === `/blob/${LOG_JOB}.txt`) {
    logFetches.push(req.headers.get('authorization'));
    const pr = pulls[pulls.length - 1];
    return new Response(policyLog(pr === undefined ? [] : policyErrors(headOf(pr))));
  }
  if (path.startsWith(`/repos/${REPO}/rules/branches/`)) {
    return reply([]); // 규칙 집합 없음
  }
  if (path.startsWith(`/repos/${REPO}/branches/`)) {
    const branch = path.slice(`/repos/${REPO}/branches/`.length);
    if (!gitOk(origin, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`)) {
      return reply({ message: 'Branch not found' }, 404);
    }
    return reply({ name: branch, protected: false, commit: { sha: git(origin, 'rev-parse', `refs/heads/${branch}`).trim() } });
  }
  switch (path) {
    case `/repos/${REPO}`:
      return reply({
        id: 1,
        full_name: REPO,
        default_branch: 'main',
        clone_url: origin,
        html_url: `https://github.example/${REPO}`,
        owner: { type: 'User' },
        allow_merge_commit: true,
        allow_squash_merge: true,
        allow_rebase_merge: true,
        delete_branch_on_merge: false,
      });
    case `/repos/${REPO}/actions/workflows`:
      return reply({ total_count: 1, workflows: [{ id: 1, name: 'ci', path: '.github/workflows/ci.yml', state: 'active' }] });
    case `/repos/${REPO}/issues`:
      return reply(issues);
    case `/repos/${REPO}/issues/1`:
      return reply(ISSUE);
    case `/repos/${REPO}/issues/2`:
      return reply(ISSUE2);
    case `/repos/${REPO}/issues/1/comments`:
    case `/repos/${REPO}/issues/2/comments`:
      return reply([]);
    default:
      unknownPaths.add(path);
      return reply({ message: 'Not Found' }, 404);
  }
});
