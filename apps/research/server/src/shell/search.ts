import { buildSearch, type SearchDoc } from '@forgestead/contract/build-search.ts';
import { type SearchResult, searchTerms } from '@forgestead/contract/search.ts';

import { CHAT_KINDS } from '../api/research.ts';
import type { Services } from '../boot/services.ts';
import { CHAT_TURNS } from '../http/job-routes.ts';

/** 통합 화면의 전체 검색: 문헌, 검색 후보, 실험, 발견, 할 일, 대화, 작업. */
export function shellSearch(s: Services, query: string): SearchResult {
  return buildSearch(query, searchTerms(query).length === 0 ? [] : s.projects.list().flatMap((p) => docsOf(s, p.id, p.name)));
}

function docsOf(s: Services, projectId: number, place: string): SearchDoc[] {
  const at = (path: string, query = ''): string => `${path}?project=${projectId}${query}`;
  return [
    ...s.references.list(projectId).map((r): SearchDoc => {
      const a = r.analysis;
      const found = a === null ? [] : [a.problem, a.method, a.results, a.data, a.limitations, a.keywords.join(', ')];
      return {
        id: `reference-${r.id}`,
        kind: '문헌',
        title: r.title,
        place,
        href: at('/literature', `&ref=${r.id}`),
        at: r.createdAt,
        texts: [r.memo, ...found, r.authors.join(', '), r.venue, r.key],
      };
    }),
    // 추가한 후보는 문헌으로 나온다
    ...s.candidates.list(projectId, 'PENDING').map((c) => ({
      id: `candidate-${c.id}`,
      kind: '문헌 후보',
      title: c.title,
      place,
      href: at('/literature', '&tab=search'),
      at: c.createdAt,
      texts: [c.summary, c.reason, c.authors.join(', '), c.venue],
    })),
    ...s.experiments.list(projectId).map((e) => ({
      id: `experiment-${e.id}`,
      kind: '실험',
      title: `실험 ${String(e.no).padStart(2, '0')}: ${e.title}`,
      place,
      href: at('/experiments', `&id=${e.id}`),
      at: e.finishedAt ?? e.createdAt,
      texts: [e.conclusion, e.hypothesis, e.memo, e.plan.steps.join('\n'), e.plan.metrics.join(', ')],
    })),
    ...s.records.findings(projectId).map((f) => ({
      id: `finding-${f.id}`,
      kind: '발견',
      title: f.text,
      place,
      href: at('/', '&view=journal'),
      at: f.createdAt,
      texts: [],
    })),
    ...s.records.todos(projectId).map((t) => ({
      id: `todo-${t.id}`,
      kind: '할 일',
      title: t.text,
      place,
      href: at('/', '&show=todos'),
      at: t.createdAt,
      texts: [],
    })),
    // 대화 화면이 보여 주는 만큼만 찾는다. 그보다 앞의 것은 열어도 화면에 없다
    ...s.jobs.list(projectId, { kinds: CHAT_KINDS, limit: CHAT_TURNS }).map((j) => ({
      id: `chat-${j.id}`,
      kind: '대화',
      title: (j.input as { readonly message?: string } | null)?.message ?? j.title,
      place,
      href: at('/chat', `&job=${j.id}`),
      at: j.createdAt,
      texts: [(j.result as { readonly text?: string } | null)?.text],
    })),
    ...s.harnessStore.tasks(projectId).map((t) => ({
      id: `task-${t.id}`,
      kind: '작업',
      title: t.title,
      place,
      href: at('/', `&task=${t.id}`),
      at: t.updatedAt,
      texts: [t.goal, t.acceptance, t.claims.join(', ')],
    })),
  ];
}
