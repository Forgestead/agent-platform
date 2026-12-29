import type { OpenIssueItem, OpenIssueList } from '@api/agent.ts';
import type { RepoListItem } from '@api/settings.ts';
import { useEffect, useRef, useState } from 'react';

import { api, ApiError } from '../../lib/api.ts';
import { changed } from '../../lib/changes.ts';
import { KEYS, readText, writeText } from '../../lib/storage.ts';
import { Refresh } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { type IssueListOk, IssueRow } from './IssueRow.tsx';
import { findRepo, initialRepo, repoEntries, type RepoEntry, repoStatus, startConfirm } from './view.ts';

/**
 * 「새 작업」의 「GitHub 이슈에서 선택」(T-033): 저장소(대상 ★ 먼저 + 내 저장소)를 고르고 그 저장소의 열린 이슈를 시작한다.
 * 열 때 저장소·대상 두 조회(함께 — 하나가 실패해도 다른 것은 쓴다), 저장소를 고를 때만 이슈 조회. 주기 조회는 없고 닫으면
 * 읽던 조회를 끊는다. 시작·다시 시작은 `POST /api/issues-start` — 대상이 아니면 서버가 검사 뒤 대상에 추가하고, 그러면 다른
 * 화면에 알린다(`changed('projects')`).
 */
const NO_REPOS = '선택할 저장소가 없습니다 — 설정 「시스템」의 설치 점검(GitHub 항목)에서 GitHub 토큰을 확인하세요';

/** 시작 뒤 이슈·목록을 다시 읽기까지(서버가 세션을 만들 틈) */
const AFTER_START_MS = 700;

type Issues =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'error'; readonly text: string }
  | { readonly status: 'ok'; readonly d: IssueListOk };

interface Repos {
  readonly loading: boolean;
  readonly ok: boolean;
  readonly reason: string;
  readonly truncated: boolean;
  readonly list: readonly RepoListItem[];
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

export function IssuePicker({
  projects,
  projFilter,
  onTargets,
  onGoto,
  reloadOverview,
}: {
  /** 지금 아는 대상 프로젝트(먼저 쓰고, 조회가 오면 바꾼다) */
  readonly projects: readonly string[];
  /** 프로젝트 줄에서 고른 것(처음 고를 저장소) */
  readonly projFilter: string;
  /** 대상 프로젝트를 새로 읽었다(프로젝트 줄과 직접 입력이 같은 목록을 쓰게) */
  readonly onTargets: (paths: readonly string[]) => void;
  /** 진행 중이거나 끝난 이슈의 「작업 보기」 */
  readonly onGoto: (sessionId: number) => void;
  readonly reloadOverview: () => void;
}) {
  const [off, setOff] = useState<string | null>(null);
  const [repos, setRepos] = useState<Repos>({ loading: true, ok: false, reason: '', truncated: false, list: [] });
  const [targets, setTargets] = useState<readonly string[]>([]);
  const [sel, setSel] = useState('');
  const [issues, setIssues] = useState<Issues>({ status: 'idle' });
  const [msg, setMsg] = useState<{ readonly text: string; readonly err: boolean } | null>(null);
  const [reloading, setReloading] = useState(false);
  const [starting, setStarting] = useState<ReadonlySet<number>>(new Set());
  // 조회마다 끊을 수단과 순번(닫거나 다른 저장소를 고르면 앞 조회의 응답은 버린다)
  const openCtl = useRef<AbortController | null>(null);
  const issueCtl = useRef<AbortController | null>(null);
  const issueSeq = useRef(0);
  const reloadCtl = useRef<AbortController | null>(null);
  const reloadSeq = useRef(0);
  const selRef = useRef('');
  const openRef = useRef(false);

  const list = repoEntries(targets, repos.list);

  const loadIssues = async (path: string) => {
    issueCtl.current?.abort();
    const my = ++issueSeq.current;
    if (path === '') {
      setIssues({ status: 'idle' });
      return;
    }
    const ctl = new AbortController();
    issueCtl.current = ctl;
    setIssues({ status: 'loading' });
    let d: OpenIssueList;
    try {
      d = await api.issues.list(path, ctl.signal);
    } catch (e) {
      if (my !== issueSeq.current || isAbort(e)) {
        return;
      }
      setIssues({ status: 'error', text: '목록을 가져오지 못했습니다. 잠시 뒤 다시 시도해 주세요.' });
      return;
    }
    if (my !== issueSeq.current) {
      return;
    }
    setIssues(d.ok ? { status: 'ok', d } : { status: 'error', text: d.result || '목록을 가져오지 못했습니다.' });
  };

  /** 저장소를 고른다(사용자가 고른 것만 다음에 열 때 고르도록 기억한다) */
  const pick = (path: string, remember = true) => {
    selRef.current = path;
    setSel(path);
    setMsg(null);
    if (remember) {
      writeText(KEYS.agentIssueRepo, path);
    }
    void loadIssues(path);
  };

  const applyTargets = (paths: readonly string[]) => {
    setTargets(paths);
    onTargets(paths);
  };

  /** 열 때: 저장소·대상 두 조회 → 처음 고를 저장소의 이슈 */
  const start = async () => {
    openCtl.current?.abort();
    reloadCtl.current?.abort();
    reloadSeq.current++;
    const ctl = new AbortController();
    openCtl.current = ctl;
    setOff(null);
    setRepos({ loading: true, ok: false, reason: '', truncated: false, list: [] });
    setTargets(projects);
    selRef.current = '';
    setSel('');
    setIssues({ status: 'idle' });
    setMsg(null);
    setReloading(false);
    const [rp, pj] = await Promise.allSettled([api.projects.repos(false, ctl.signal), api.projects.list(ctl.signal)]);
    if (ctl.signal.aborted) {
      return;
    }
    const pjv = pj.status === 'fulfilled' ? pj.value : null;
    if (pjv !== null && pjv.enabled === false) {
      setOff('이슈 에이전트가 비활성 상태입니다. 설정 → GitHub 연결에서 활성화하세요.');
      return;
    }
    const tg = pjv !== null && Array.isArray(pjv.projects) ? pjv.projects.map((p) => p.path) : projects;
    if (pjv !== null) {
      applyTargets(tg);
    }
    const r: Repos =
      rp.status === 'fulfilled' && rp.value.ok
        ? { loading: false, ok: true, reason: '', truncated: rp.value.truncated, list: rp.value.repos }
        : {
            loading: false,
            ok: false,
            reason: rp.status === 'fulfilled' && !rp.value.ok ? rp.value.reason : '저장소 목록을 불러오지 못했습니다.',
            truncated: false,
            list: [],
          };
    setRepos(r);
    const first = initialRepo(repoEntries(tg, r.list), readText(KEYS.agentIssueRepo) ?? '', projFilter);
    pick(first, false);
  };

  /** 닫으면 읽던 조회를 끊고, 늦게 온 응답을 버린다 */
  const stop = () => {
    openRef.current = false;
    issueSeq.current++;
    reloadSeq.current++;
    openCtl.current?.abort();
    issueCtl.current?.abort();
    reloadCtl.current?.abort();
  };
  useEffect(() => {
    openRef.current = true;
    void start();
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 열 때만
  }, []);

  const reloadRepos = async () => {
    reloadCtl.current?.abort();
    const ctl = new AbortController();
    reloadCtl.current = ctl;
    const my = ++reloadSeq.current;
    setReloading(true);
    void loadIssues(selRef.current);
    try {
      const d = await api.projects.repos(true, ctl.signal);
      if (my !== reloadSeq.current) {
        return;
      }
      setRepos((prev) =>
        d.ok
          ? { loading: false, ok: true, reason: '', truncated: d.truncated, list: d.repos }
          : { ...prev, loading: false, ok: false, reason: d.reason, truncated: false },
      );
    } catch (e) {
      if (my !== reloadSeq.current || isAbort(e)) {
        return;
      }
      setRepos((prev) => ({ ...prev, loading: false, ok: false, reason: '저장소 목록을 불러오지 못했습니다.' }));
    } finally {
      if (my === reloadSeq.current) {
        setReloading(false);
      }
    }
  };

  const startIssue = async (it: OpenIssueItem, d: IssueListOk) => {
    if (starting.has(it.iid)) {
      return;
    }
    const ask = startConfirm(it, d);
    if (ask !== '' && !confirm(ask)) {
      return;
    }
    setStarting((s) => new Set(s).add(it.iid));
    setMsg(null);
    let ok = false;
    let added = false;
    let text: string;
    try {
      const r = await api.issues.start(d.project, it.iid);
      ok = r.ok === true;
      added = r.added === true;
      text = String(r.result || (ok ? '큐에 넣었습니다.' : '시작하지 못했습니다.'));
    } catch (e) {
      text =
        e instanceof ApiError && e.status !== 0
          ? `시작하지 못했습니다(HTTP ${e.status}).`
          : '시작하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
    }
    const line = text.split('\n')[0] ?? '';
    toast(line, ok ? 'ok' : 'err');
    if (openRef.current && selRef.current.toLowerCase() === d.project.toLowerCase()) {
      setMsg({ text: line, err: !ok });
    }
    if (added) {
      // 다른 화면(설정의 대상 프로젝트 칩·리서치 목록)과 이 화면의 거르기가 다시 읽도록. 이 화면의 ★ 는 여기서 바로 고친다
      changed('projects');
      try {
        const pj = await api.projects.list();
        if (Array.isArray(pj.projects)) {
          applyTargets(pj.projects.map((p) => p.path));
        }
      } catch {
        // ★ 는 다음에 열 때
      }
    }
    setTimeout(() => {
      setStarting((s) => {
        const next = new Set(s);
        next.delete(it.iid);
        return next;
      });
      reloadOverview();
      if (openRef.current && selRef.current !== '') {
        void loadIssues(selRef.current);
      }
    }, AFTER_START_MS);
  };

  const entry = findRepo(list, sel);
  const d = issues.status === 'ok' ? issues.d : null;
  const status = d !== null && entry !== undefined ? repoStatus(d, entry) : null;
  const archived = !!(d?.archived || entry?.archived);

  if (off !== null) {
    return (
      <div className="callout info" id="ilOff">
        <span>{off}</span>
      </div>
    );
  }
  const note = repos.loading
    ? ''
    : repos.ok
      ? repos.truncated
        ? '일부만 표시합니다(저장소가 많아 목록이 잘렸습니다).'
        : ''
      : repos.reason || '저장소 목록을 불러오지 못했습니다.';
  return (
    <section className="ilx" id="ilPick" aria-label="GitHub 이슈">
      <div className="ilx-head">
        <label className="l" htmlFor="ilRepo">
          저장소
        </label>
        <select className="in" id="ilRepo" value={entry?.path ?? ''} disabled={list.length === 0} onChange={(e) => pick(e.target.value)}>
          {entry === undefined ? <option value="">저장소 선택</option> : null}
          {list.map((e) => (
            <option key={e.path} value={e.path}>
              {repoLabel(e)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn"
          id="ilReload"
          disabled={reloading || repos.loading}
          title="GitHub에서 저장소와 이슈를 새로고침합니다"
          aria-label="새로고침"
          onClick={() => void reloadRepos()}
        >
          <Refresh />
        </button>
      </div>
      <div className={`ilx-note${repos.loading || repos.ok ? '' : ' err'}`} id="ilNote" role="status">
        {note}
      </div>
      <div className="ilx-status" id="ilStatus">
        {status?.text ?? ''}
      </div>
      <div className={`ilx-msg${msg?.err ? ' err' : ''}`} id="ilMsg" role="status" hidden={msg === null}>
        {msg?.text ?? ''}
      </div>
      <div className="ilist" id="ilist">
        {entry === undefined && issues.status === 'idle' ? (
          repos.loading ? null : (
            <div className="md-empty">{list.length === 0 ? NO_REPOS : '저장소를 선택하세요.'}</div>
          )
        ) : issues.status === 'loading' || issues.status === 'idle' ? (
          <>
            <div className="skel" />
            <div className="skel" style={{ width: '70%' }} />
            <div className="skel" style={{ width: '85%' }} />
          </>
        ) : issues.status === 'error' ? (
          <div className="md-empty">{issues.text}</div>
        ) : issues.d.issues.length === 0 ? (
          <div className="md-empty">열린 이슈가 없습니다.</div>
        ) : (
          issues.d.issues.map((it) => (
            <IssueRow
              key={it.iid}
              it={it}
              d={issues.d}
              archived={archived}
              busy={starting.has(it.iid)}
              onGo={() => it.sessionId !== undefined && onGoto(it.sessionId)}
              onStart={() => void startIssue(it, issues.d)}
            />
          ))
        )}
      </div>
    </section>
  );
}

const repoLabel = (e: RepoEntry): string =>
  [e.target ? '★ ' : '', e.path, e.isPrivate ? ' (비공개)' : '', e.archived ? ' (보관됨)' : ''].join('');
