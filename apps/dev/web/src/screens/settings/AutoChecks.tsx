import type { ProjectChecksView } from '@api/settings.ts';
import { useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';

/** 프로젝트 설정의 「자동 검사」 줄: 켜기 전에 이 저장소에서 찾은 명령을 보여 준다. 저장은 설정 창의 「저장」이 한다. */
export function AutoChecks({
  path,
  on,
  disabled,
  command,
  onChange,
}: {
  readonly path: string;
  readonly on: boolean;
  readonly disabled: boolean;
  /** 정해 둔 검사 명령(있으면 찾은 명령 대신 돈다). */
  readonly command: string;
  readonly onChange: (on: boolean) => void;
}) {
  const [found, setFound] = useState<ProjectChecksView | null>(null);
  const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);

  const load = async () => {
    if (loadingRef.current) {
      return;
    }
    loadingRef.current = true;
    setLoading(true);
    try {
      setFound(await api.projectSettings.checks(path));
    } catch (e) {
      setFound({ branch: '', checks: [], notes: [], error: `검사를 찾지 못했습니다: ${errorText(e)}` });
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  };

  return (
    <>
      <label htmlFor="psCheckGate">자동 검사</label>
      <div className="psGate">
        <label className="psChk">
          <input
            type="checkbox"
            id="psCheckGate"
            checked={on}
            disabled={disabled}
            onChange={(e) => {
              onChange(e.target.checked);
              if (e.target.checked && found === null) {
                void load();
              }
            }}
          />
          수정 뒤 타입, 린트, 빌드, 테스트 검사
        </label>
        <button type="button" className="btn sm" id="psFindChecks" disabled={disabled || loading} onClick={() => void load()}>
          {loading ? '찾는 중' : '검사 찾기'}
        </button>
      </div>
      {found !== null ? <FoundChecks found={found} command={command} /> : null}
      <span className="hint">
        이 PC에서 의존성을 설치하고 저장소의 스크립트를 실행합니다 · 수정 전부터 있던 실패는 막지 않고, 새 실패만 다시 고치게 합니다 · 검사
        설정이 바뀌면 자동으로 올리지 않습니다 · 구성 묶음에 싣지 않습니다
      </span>
    </>
  );
}

function FoundChecks({ found, command }: { readonly found: ProjectChecksView; readonly command: string }) {
  if (found.error !== null) {
    return <div className="psFound pserr">{found.error}</div>;
  }
  const kept = command.trim() === '' ? found.checks : found.checks.filter((c) => KEPT.has(c.label));
  return (
    <div className="psFound" id="psFound">
      {found.checks.length === 0 ? (
        <div>{found.branch} 브랜치에서 실행할 검사를 찾지 못했습니다. 「검사 명령」에 적으면 그 명령을 실행합니다.</div>
      ) : null}
      {kept.map((c) => (
        <div className="psFoundRow" key={c.id}>
          <b>{c.label}</b>
          <code>{c.command}</code>
          {c.dir === '' ? null : <span>{c.dir}</span>}
        </div>
      ))}
      {command.trim() === '' ? null : (
        <div className="psFoundRow">
          <b>검사 명령</b>
          <code>{command.trim()}</code>
          <span>위에서 정한 명령이 찾은 명령을 대신합니다</span>
        </div>
      )}
      {found.notes.map((n) => (
        <div key={n}>{n}</div>
      ))}
    </div>
  );
}

/** 검사 명령을 정해 두어도 함께 도는 것. */
const KEPT: ReadonlySet<string> = new Set(['의존성 설치', 'MyBatis 매퍼']);
