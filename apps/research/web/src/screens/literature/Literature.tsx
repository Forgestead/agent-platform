import { api } from '../../lib/api.ts';
import { useResource } from '../../lib/resource.ts';
import { type LiteratureTab, literatureTab, queryId, setQuery, useRoute } from '../../lib/router.ts';
import { useActiveOf, useProject } from '../../lib/store.ts';
import { GitNotice } from './GitNotice.tsx';
import { Library } from './Library.tsx';
import { LiteratureMap } from './map/LiteratureMap.tsx';
import { Search } from './Search.tsx';

const SUBS: readonly { readonly id: LiteratureTab; readonly label: string }[] = [
  { id: 'compare', label: '한눈에' },
  { id: 'library', label: '서재' },
  { id: 'search', label: '검색' },
];

/**
 * ② 문헌: 하위 탭 세 개(한눈에, 서재, 검색). 하위 탭은 주소 쿼리 `tab` 에 둔다(뒤로 가기, 발견 카드의 링크).
 * 세 목록을 여기서 읽어 하위 탭 이름 옆 수를 보인다.
 */
export function Literature({ projectId }: { readonly projectId: number }) {
  const route = useRoute();
  const project = useProject();
  const q = route.tab === 'literature' ? route.query : new URLSearchParams();
  const sub = literatureTab(q);
  const focusRef = queryId(q, 'ref');

  const refs = useResource(`refs:${projectId}`, (signal) => api.references.list(projectId, signal), {
    projectId,
    kinds: ['reference'],
    jobKinds: ['ANALYZE'],
  });
  const comps = useResource(`comps:${projectId}`, (signal) => api.comparisons(projectId, signal), {
    projectId,
    kinds: ['comparison', 'positioning', 'reference', 'project'],
    jobKinds: ['COMPARE', 'VERIFY'],
  });
  const cands = useResource(`cands:${projectId}`, (signal) => api.candidates.list(projectId, undefined, signal), {
    projectId,
    kinds: ['candidate'],
    jobKinds: ['SEARCH'],
  });
  const analyzing = useActiveOf(projectId, ['ANALYZE']);

  const counts: Readonly<Record<LiteratureTab, number | null>> = {
    library: refs.data?.length ?? null,
    compare: comps.data?.items.length ?? null,
    search: cands.data?.filter((c) => c.state === 'PENDING' || c.state === 'ADDING').length ?? null,
  };

  const pick = (s: LiteratureTab) => setQuery({ tab: s === 'compare' ? null : s, ref: null });

  return (
    <div className="wrap lit">
      <div className="screen-h">
        <h1>문헌</h1>
        <div className="seg" role="tablist" aria-label="문헌 하위 탭">
          {SUBS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              id={`lit-tab-${s.id}`}
              aria-selected={sub === s.id}
              aria-controls={`lit-pane-${s.id}`}
              tabIndex={sub === s.id ? 0 : -1}
              onClick={() => pick(s.id)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  const i = SUBS.findIndex((x) => x.id === sub);
                  const next = SUBS[(i + (e.key === 'ArrowRight' ? 1 : SUBS.length - 1)) % SUBS.length];
                  if (next !== undefined) {
                    pick(next.id);
                    document.getElementById(`lit-tab-${next.id}`)?.focus();
                  }
                }
              }}
            >
              {s.label}
              {counts[s.id] === null ? null : <span className="cnt">{counts[s.id]}</span>}
            </button>
          ))}
        </div>
        <span className="sp" />
        {analyzing.length > 0 ? (
          <span className="chip run" role="status">
            <span className="spin" aria-hidden="true" /> 논문 분석 {analyzing.length}개 진행·대기
          </span>
        ) : null}
      </div>

      {project === null || project.missing ? null : <GitNotice projectId={projectId} />}

      <div role="tabpanel" id={`lit-pane-${sub}`} aria-labelledby={`lit-tab-${sub}`}>
        {sub === 'library' ? <Library projectId={projectId} root={project?.root ?? ''} refs={refs} focusId={focusRef} /> : null}
        {sub === 'compare' ? <LiteratureMap projectId={projectId} comps={comps} focusId={focusRef} /> : null}
        {sub === 'search' ? <Search projectId={projectId} cands={cands} refs={refs.data ?? []} /> : null}
      </div>
    </div>
  );
}
