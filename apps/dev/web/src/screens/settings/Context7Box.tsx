import type { Context7View } from '@api/settings.ts';
import { useCallback, useEffect, useState } from 'react';

import { api } from '../../lib/api.ts';
import { toast } from '../../ui/toast.tsx';

const SITE = 'https://context7.com';

/** 스위치 아래의 한 줄: 쓸 수 없는 이유가 있으면 그것부터 말한다. */
export function context7Hint(v: Context7View): string {
  if (v.enabledFixed) {
    return 'CONTEXT7_ENABLED 환경 변수로 지정되어 화면에서 바꿀 수 없습니다.';
  }
  if (!v.mcpEnabled) {
    return 'MCP_ENABLED가 false라서 사용하지 않습니다.';
  }
  if (!v.enabled) {
    return '활성화하면 라이브러리 이름, 버전, 검색어가 외부 서비스인 Context7로 전송됩니다.';
  }
  return v.registered
    ? '직접 등록한 context7 서버가 있습니다. 이슈의 설계와 수정에는 기본 제공 서버를 사용합니다.'
    : '전송한 검색어는 이슈의 활동 로그에서 볼 수 있습니다. 프로젝트별로는 프로젝트 설정에서 끌 수 있습니다.';
}

/** 기본 제공 MCP 서버. 저장한 키는 다시 보여 주지 않는다. */
export function Context7Box({ reload }: { readonly reload: number }) {
  const [view, setView] = useState<Context7View | null>(null);
  const [failed, setFailed] = useState(false);
  const [key, setKey] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setView(await api.mcp.context7.view());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, reload]);

  const act = async (run: () => Promise<{ readonly ok: boolean; readonly result: string }>): Promise<void> => {
    setBusy(true);
    try {
      const r = await run();
      toast(r.result, r.ok ? 'ok' : 'err');
      if (r.ok) {
        setKey('');
        setEditing(false);
      }
    } catch {
      toast('저장 실패', 'err');
    }
    setBusy(false);
    void load();
  };
  const removeKey = () => {
    if (confirm('저장된 Context7 API 키를 삭제할까요? 키 없이 계속 사용할 수 있습니다.')) {
      void act(() => api.mcp.context7.removeKey());
    }
  };

  return (
    <div id="mcpBuiltin">
      <div className="sec" style={{ margin: '2px 0 6px' }}>
        <span>기본 제공</span>
      </div>
      {view === null ? (
        <div className="hint">{failed ? '불러오지 못했습니다.' : '불러오는 중…'}</div>
      ) : (
        <>
          <label className="autoRow" style={{ flexWrap: 'nowrap' }}>
            <input
              type="checkbox"
              id="c7Enabled"
              checked={view.enabled}
              disabled={busy || view.enabledFixed}
              onChange={(e) => {
                const on = e.target.checked;
                void act(() => api.mcp.context7.setEnabled(on));
              }}
            />
            <span>
              <b>Context7</b> · 이슈의 설계와 수정에서 라이브러리 공식 문서 조회
            </span>
          </label>
          <div className="hint" id="c7Hint">
            {context7Hint(view)}
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', margin: '8px 0 14px' }}>
            <span className="hint" id="c7Usage" style={{ flex: 1, minWidth: 200 }}>
              이번 달 조회 {view.calls.toLocaleString()}회 · API 키 {view.hasKey ? '저장됨' : '없음(없어도 사용 가능)'}
            </span>
            {view.keyFixed ? null : (
              <>
                <button type="button" className="btn sm" id="c7EditKey" disabled={busy} onClick={() => setEditing(!editing)}>
                  {editing ? '취소' : view.hasKey ? 'API 키 교체' : 'API 키 추가'}
                </button>
                {view.hasKey ? (
                  <button type="button" className="btn sm danger" id="c7RemoveKey" disabled={busy} onClick={removeKey}>
                    API 키 삭제
                  </button>
                ) : null}
              </>
            )}
          </div>
          {editing ? (
            <form
              className="toolbar"
              style={{ marginBottom: 14 }}
              onSubmit={(e) => {
                e.preventDefault();
                void act(() => api.mcp.context7.saveKey(key.trim()));
              }}
            >
              <div className="field">
                <input
                  id="c7Key"
                  type="password"
                  aria-label="Context7 API 키"
                  placeholder="ctx7sk-…"
                  autoComplete="off"
                  spellCheck={false}
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                />
              </div>
              <button type="submit" className="btn primary" id="c7SaveKey" disabled={busy || key.trim() === ''}>
                저장
              </button>
              <span className="hint">
                <a href={SITE} target="_blank" rel="noopener">
                  Context7
                </a>
                에서 무료로 만들 수 있고, 이 PC의 설정 파일에만 저장됩니다.
              </span>
            </form>
          ) : null}
        </>
      )}
    </div>
  );
}
