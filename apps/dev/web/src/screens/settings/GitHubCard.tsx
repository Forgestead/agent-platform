import type { GitHubConnectionCheck, GitHubConnectionView } from '@api/settings.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '../../lib/api.ts';
import { changed, useOnShow } from '../../lib/changes.ts';
import { Branch } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { sectionHash } from './sections.ts';

const NEW_TOKEN = 'https://github.com/settings/personal-access-tokens/new';
const CLASSIC_TOKEN = 'https://github.com/settings/tokens/new?scopes=repo&description=Dev%20Agent';

/** fine-grained 토큰에 줄 권한. 이름과 값은 GitHub 화면에 나오는 그대로다. 설치 점검의 안내(`ops/github-check.ts`)와 같게 둔다. */
const TOKEN_PERMISSIONS: readonly {
  readonly use: string;
  readonly required: boolean;
  readonly names: readonly string[];
  readonly access: 'Read and write' | 'Read-only';
}[] = [
  { use: '이슈 처리와 PR 생성', required: true, names: ['Contents', 'Issues', 'Pull requests'], access: 'Read and write' },
  { use: 'PR 뒤 자동화', required: false, names: ['Actions', 'Commit statuses'], access: 'Read-only' },
  { use: '현황의 배포와 보안 알림', required: false, names: ['Actions', 'Deployments', 'Dependabot alerts'], access: 'Read-only' },
];

/** 연결 상태 한 줄. 확인이 끝나기 전에는 저장 여부만 말한다. */
export function connectionLine(
  view: GitHubConnectionView,
  check: GitHubConnectionCheck | null,
): { readonly tone: string; readonly text: string } {
  if (!view.connected) {
    return { tone: 'gray', text: '연결 안 됨' };
  }
  if (check === null) {
    return { tone: 'gray', text: '확인 중' };
  }
  return check.ok ? { tone: 'ok', text: '연결됨' } : { tone: 'err', text: '확인 필요' };
}

/** GitHub 토큰을 넣고 이슈 에이전트를 켜고 끄는 카드. 재시작하지 않는다. 저장한 토큰은 다시 보여 주지 않는다. */
export function GitHubCard() {
  const [view, setView] = useState<GitHubConnectionView | null | 'failed'>(null);
  const [check, setCheck] = useState<GitHubConnectionCheck | null>(null);
  const [token, setToken] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const my = ++seq.current;
    try {
      const v = await api.github.view();
      if (my !== seq.current) {
        return;
      }
      setView(v);
      const c = v.connected ? await api.github.check() : null;
      if (my === seq.current) {
        setCheck(c);
      }
    } catch {
      if (my === seq.current) {
        setView((prev) => prev ?? 'failed');
      }
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useOnShow(load);

  const act = async (run: () => Promise<{ readonly ok: boolean; readonly result: string }>): Promise<boolean> => {
    if (busy) {
      return false;
    }
    setBusy(true);
    let ok = false;
    try {
      const r = await run();
      ok = r.ok;
      toast(r.result, r.ok ? 'ok' : 'err');
    } catch {
      toast('저장 실패', 'err');
    }
    setBusy(false);
    if (ok) {
      changed('projects'); // 저장소를 읽을 수 있게 되었거나 없게 되었다
      setCheck(null);
    }
    void load();
    return ok;
  };
  const connect = async () => {
    if (token.trim() !== '' && (await act(() => api.github.connect(token)))) {
      setToken('');
      setReplacing(false);
    }
  };
  const disconnect = () => {
    if (confirm('저장된 토큰을 삭제하고 연결을 해제할까요? 이슈 에이전트와 조사도 비활성화됩니다.')) {
      void act(() => api.github.disconnect());
    }
  };

  const v = view === 'failed' ? null : view;
  const line = v === null ? null : connectionLine(v, check);
  const asking = v !== null && !v.tokenFixed && (!v.connected || replacing);
  return (
    <section className="card">
      <h2>
        <span className="ic">
          <Branch />
        </span>
        GitHub 연결
        <span className="sp" />
        {line === null ? null : (
          <span className={`badge ${line.tone}`} id="ghState">
            {line.text}
          </span>
        )}
      </h2>
      {view === null ? <div className="skel" style={{ width: '60%' }} /> : null}
      {view === 'failed' ? <div className="md-empty">연결 상태를 불러오지 못했습니다.</div> : null}
      {v === null ? null : (
        <>
          {v.connected ? (
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <span id="ghAccount" style={{ flex: 1, minWidth: 0 }}>
                {check === null ? (
                  '계정을 확인하는 중…'
                ) : check.ok ? (
                  <>
                    <b>{check.login}</b>
                    <span className="hint"> · {check.expiresAt === null ? '만료일 없음' : `토큰 만료일 ${check.expiresAt}`}</span>
                  </>
                ) : (
                  check.result
                )}
              </span>
              {v.tokenFixed ? null : (
                <>
                  <button type="button" className="btn sm" id="ghReplace" disabled={busy} onClick={() => setReplacing(!replacing)}>
                    {replacing ? '취소' : '토큰 교체'}
                  </button>
                  <button type="button" className="btn sm danger" id="ghDisconnect" disabled={busy} onClick={disconnect}>
                    연결 해제
                  </button>
                </>
              )}
            </div>
          ) : null}
          {v.tokenFixed ? <div className="hint">토큰이 GITHUB_TOKEN 환경 변수로 지정되어 화면에서 바꿀 수 없습니다.</div> : null}
          {asking ? (
            <>
              <ol className="ghSteps">
                <li>
                  <a href={NEW_TOKEN} target="_blank" rel="noopener">
                    GitHub에서 토큰 만들기
                  </a>
                  를 열고 <b>Resource owner</b>에서 저장소의 소유자(개인 계정 또는 조직)를, <b>Repository access</b>에서{' '}
                  <b>All repositories</b>를 선택합니다.
                </li>
                <li>
                  <b>Permissions</b>에서 아래 권한을 추가합니다.
                  <ul className="ghPerms" id="ghPerms">
                    {TOKEN_PERMISSIONS.map((g) => (
                      <li key={g.use} className={g.required ? 'must' : undefined}>
                        <div className="use">
                          <span className={g.required ? 'badge ok' : 'badge gray'}>{g.required ? '필수' : '선택'}</span>
                          <span>{g.use}</span>
                        </div>
                        <div className="names">
                          {g.names.map((n) => (
                            <b key={n}>{n}</b>
                          ))}
                          <span className="access">{g.access}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </li>
                <li>만든 토큰을 아래에 붙여 넣습니다. 조직에 따라 관리자가 승인해야 쓸 수 있습니다.</li>
              </ol>
              <div className="hint">
                이 토큰은 소유자 하나의 저장소만 읽습니다. 개인 저장소와 조직 저장소를 함께 쓰려면{' '}
                <a href={CLASSIC_TOKEN} target="_blank" rel="noopener">
                  classic 토큰
                </a>
                을 <b>repo</b> 범위로 만드세요.
              </div>
              <form
                className="toolbar"
                onSubmit={(e) => {
                  e.preventDefault();
                  void connect();
                }}
              >
                <div className="field">
                  <input
                    id="ghToken"
                    type="password"
                    aria-label="GitHub 토큰"
                    placeholder="github_pat_…"
                    autoComplete="off"
                    spellCheck={false}
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                  />
                </div>
                <button type="submit" className="btn primary" id="ghConnect" disabled={busy || token.trim() === ''}>
                  {busy ? '확인 중…' : '연결'}
                </button>
              </form>
              <div className="hint">토큰은 이 PC의 설정 파일에만 저장되고 에이전트 세션에는 전달되지 않습니다.</div>
            </>
          ) : null}
          {v.connected || v.enabled ? (
            <>
              <div className="sec" style={{ margin: '14px 0 6px' }}>
                <span>이슈 에이전트</span>
              </div>
              <label className="autoRow">
                <input
                  type="checkbox"
                  id="ghEnabled"
                  checked={v.enabled}
                  disabled={busy || v.enabledFixed}
                  onChange={(e) => {
                    const on = e.target.checked;
                    void act(() => api.github.setEnabled(on));
                  }}
                />
                <span>이슈 에이전트와 조사 활성화</span>
              </label>
              <div className="hint">
                {v.enabledFixed
                  ? 'ISSUE_ENABLED 환경 변수로 지정되어 화면에서 바꿀 수 없습니다.'
                  : v.enabled
                    ? '대상 프로젝트로 추가한 저장소에서만 동작합니다.'
                    : '비활성화하면 새 이슈를 찾지 않고, 진행 중이던 세션은 다시 활성화할 때 이어집니다.'}{' '}
                <a href={appUrl(`/settings${sectionHash('projects')}`)}>대상 프로젝트 선택</a>
              </div>
            </>
          ) : null}
        </>
      )}
    </section>
  );
}
