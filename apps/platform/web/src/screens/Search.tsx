import type { OverviewView, PlatformOverview } from '@api/overview.ts';
import type { PlatformHits, SearchView } from '@api/search.ts';
import { QUERY_MAX, QUERY_MIN, type SearchHit, searchTerms } from '@forgestead/contract/search.ts';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';

import { api } from '../lib/api.ts';
import { ago } from '../lib/overview.ts';
import { isMac, isSearchKey, pieces, searchHref, searchKeyLabel } from '../lib/search.ts';
import { Empty, Head, Icon, PlatformIcon, PlatformName } from '../ui/bits.tsx';

const WAIT_MS = 250;
/** 플랫폼마다 먼저 보이는 수 */
const FIRST = 5;
const SEARCH_ICON = 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4';

interface Found {
  readonly query: string;
  readonly view: SearchView | null;
  readonly error: string | null;
}

/** 전체 검색: 검색어를 실행 중인 플랫폼에 함께 보내고, 찾은 것을 플랫폼마다 나눠 보인다. 무엇을 찾는지는 플랫폼이 정한다. */
export function Search({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  const [query, setQuery] = useState(() => new URLSearchParams(location.search).get('q') ?? '');
  const [found, setFound] = useState<Found | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const wanted = query.trim();
  const terms = searchTerms(wanted);
  const ready = terms.length > 0;

  useEffect(() => {
    history.replaceState(null, '', searchHref(wanted));
    if (!ready) {
      setFound(null);
      return;
    }
    let left = false;
    const timer = setTimeout(async () => {
      let next: Found;
      try {
        next = { query: wanted, view: await api.search(wanted), error: null };
      } catch (e) {
        next = { query: wanted, view: null, error: e instanceof Error ? e.message : String(e) };
      }
      // 그 사이 검색어가 바뀌었으면 늦게 온 답을 버린다
      if (!left) {
        setFound(next);
      }
    }, WAIT_MS);
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [wanted, ready]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (isSearchKey(e, isMac())) {
        input.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** 위아래로 결과를 옮겨 다니고, 검색 칸에서 Enter 는 첫 결과를 연다. */
  const onKey = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || !['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) {
      return;
    }
    const links = [...(results.current?.querySelectorAll<HTMLAnchorElement>('a.r') ?? [])];
    const at = links.indexOf(document.activeElement as HTMLAnchorElement);
    const typing = document.activeElement === input.current;
    if (e.key === 'Enter') {
      // 아직 앞 검색어의 결과가 보일 때는 열지 않는다
      if (typing && found?.query === wanted) {
        links[0]?.click();
      }
    } else if (typing || at >= 0) {
      e.preventDefault();
      const next = at + (e.key === 'ArrowDown' ? 1 : -1);
      (next < 0 ? input.current : links[Math.min(next, links.length - 1)])?.focus();
    }
  };

  return (
    <div className="search" onKeyDown={onKey}>
      <Head title="검색" sub={`모든 플랫폼에서 한 번에 찾습니다. 어느 화면에서나 ${searchKeyLabel(isMac())}로 열 수 있습니다.`} />
      <label className="find">
        <Icon d={SEARCH_ICON} />
        <input
          ref={input}
          type="search"
          value={query}
          maxLength={QUERY_MAX}
          placeholder="검색어 입력"
          aria-label="검색어"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div ref={results} className="stack" aria-live="polite" aria-busy={ready && found?.query !== wanted}>
        {!ready ? (
          <Scope view={view} short={wanted !== ''} />
        ) : found === null ? null : found.view === null ? (
          <section className="card">
            <Empty title="검색하지 못했습니다">{found.error}</Empty>
          </section>
        ) : (
          <Results key={found.query} view={view} found={found.view} terms={searchTerms(found.query)} now={now} />
        )}
      </div>
    </div>
  );
}

/** 검색하기 전: 플랫폼마다 무엇을 찾을 수 있는지 */
function Scope({ view, short }: { readonly view: OverviewView; readonly short: boolean }) {
  const rows = view.platforms.filter((p) => p.search !== null);
  return (
    <section className="card">
      <h2>{short ? `${QUERY_MIN}자 이상 입력하세요` : '검색할 수 있는 항목'}</h2>
      {rows.length === 0 ? (
        <p className="m">실행 중인 플랫폼이 없거나 검색을 지원하지 않는 버전입니다.</p>
      ) : (
        <ul className="rows">
          {rows.map((p) => (
            <li key={p.id} className="r">
              <PlatformIcon p={p} />
              <span className="b">
                <PlatformName p={p} />
                <span className="m">{p.search}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const WHY: Readonly<Record<Exclude<PlatformHits['state'], 'ok'>, string>> = {
  off: '실행 중이 아니라서 검색하지 못했습니다.',
  old: '검색을 지원하지 않는 버전입니다. 새 버전으로 업데이트하세요.',
  error: '검색 결과를 불러오지 못했습니다.',
};

interface ResultsProps {
  readonly view: OverviewView;
  readonly found: SearchView;
  readonly terms: readonly string[];
  readonly now: number;
}

function Results({ view, found, terms, now }: ResultsProps) {
  const rows = found.platforms.flatMap((hits) => {
    const platform = view.platforms.find((p) => p.id === hits.id);
    return platform === undefined ? [] : [{ hits, platform }];
  });
  const none = rows.every((r) => r.hits.total === 0);
  return (
    <>
      {none ? (
        <section className="card">
          <Empty title="검색 결과가 없습니다">검색어를 줄이거나 다른 단어로 검색해 보세요.</Empty>
        </section>
      ) : null}
      {rows
        .filter((r) => r.hits.total > 0)
        .map((r) => (
          <Group key={r.platform.id} platform={r.platform} found={r.hits} terms={terms} now={now} />
        ))}
      {rows.map(({ hits, platform }) =>
        hits.state === 'ok' ? null : (
          <div key={platform.id} className="callout warn">
            <PlatformIcon p={platform} />
            <span>
              <PlatformName p={platform} /> {WHY[hits.state]}
            </span>
            <a className="btn" href="/settings#platforms">
              확인
            </a>
          </div>
        ),
      )}
    </>
  );
}

interface GroupProps {
  readonly platform: PlatformOverview;
  readonly found: PlatformHits;
  readonly terms: readonly string[];
  readonly now: number;
}

function Group({ platform, found, terms, now }: GroupProps) {
  const [all, setAll] = useState(false);
  const shown = all ? found.hits : found.hits.slice(0, FIRST);
  return (
    <section className="card feed" aria-label={platform.label}>
      <h2>
        <PlatformIcon p={platform} />
        {platform.label}
        <span className="c">{found.total}</span>
      </h2>
      <ul className="rows">
        {shown.map((h) => (
          <li key={h.id}>
            <Hit hit={h} terms={terms} now={now} />
          </li>
        ))}
      </ul>
      {shown.length < found.hits.length ? (
        <button type="button" className="btn sm more" onClick={() => setAll(true)}>
          {found.hits.length - shown.length}개 더 보기
        </button>
      ) : found.total > found.hits.length ? (
        <p className="m more">{found.hits.length}개까지 표시합니다. 더 찾으려면 검색어를 추가하세요.</p>
      ) : null}
    </section>
  );
}

function Hit({ hit, terms, now }: { readonly hit: SearchHit; readonly terms: readonly string[]; readonly now: number }) {
  return (
    <a className="r" href={hit.href}>
      <span className="badge">{hit.kind}</span>
      <span className="b">
        <span className="t">
          <Marked text={hit.title} terms={terms} />
        </span>
        {hit.snippet === null ? null : (
          <span className="snip">
            <Marked text={hit.snippet} terms={terms} />
          </span>
        )}
        <span className="m">{[hit.place, ago(hit.at, now)].filter(Boolean).join(', ')}</span>
      </span>
      <span className="go">
        <Icon d="M9 6l6 6-6 6" size={16} />
      </span>
    </a>
  );
}

function Marked({ text, terms }: { readonly text: string; readonly terms: readonly string[] }) {
  return pieces(text, terms).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text));
}
