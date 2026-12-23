import { Fragment, type MouseEvent, type ReactNode, useEffect, useMemo, useRef } from 'react';

import { fmt } from '../../lib/format.ts';
import { Ext, ListTree, Maximize, Pin, Refresh, Search, X } from '../../ui/icons.tsx';
import { View } from './FileView.tsx';
import { type FilePanelApi, isErr, type PanelState } from './use-file-panel.ts';
import { changedDirs, type ChangeKind, fileModes, splitPath, type ViewMode } from './view-files.ts';

/**
 * 파일 패널: 폴더 트리 | 파일 보기(원문·마크다운 미리보기·git 변경분·그 요청의 변경). 대화 창과 별도 창(`#…&pop=1`)이 함께 쓴다.
 * 서버는 작업 공간 루트 안만 읽어 준다(읽기 전용, 경로는 루트 기준 상대 경로 '/').
 *
 * - 열어 둔 파일은 3초마다 수정 시각만 확인하고(`ifMtime`) 바뀌었으면 다시 읽는다. 작업 중이면 펼친 폴더도 6초마다 다시 읽는다.
 * - 조회는 순번을 매겨 늦게 온 옛 응답이 새 응답을 덮지 않게 한다. 파일을 처음부터 읽는 동안에는 수정 시각 확인을 보내지 않는다.
 * - 트리는 평소 접혀 있다가 버튼·경로를 누르면 파일 위에 겹쳐 뜨고(`treeopen`, 파일을 고르면 닫힘) 핀으로 옆에 고정(`pin`)한다.
 * - 문서 미리보기는 `md-doc.ts` 의 `mdDoc`(모든 글을 이스케이프 — 그 함수의 설명) 결과만 HTML 로 넣고, 그 안의 파일 링크(`data-open`)는
 *   위임 클릭으로 받는다.
 */

function Tree({
  st,
  changed,
  onPick,
}: {
  readonly st: PanelState;
  readonly changed: ReadonlyMap<string, ChangeKind>;
  readonly onPick: (e: MouseEvent) => void;
}) {
  const dirs = useMemo(() => changedDirs(changed), [changed]);
  const walk = (dir: string, depth: number): ReactNode => {
    const d = st.dirs.get(dir);
    const pad = { paddingLeft: 10 + depth * 14 };
    if (d === undefined) {
      return (
        <div className="fnote" style={pad}>
          불러오는 중…
        </div>
      );
    }
    if (isErr(d)) {
      return <div className="fnote">{d.result}</div>;
    }
    if (d.items.length === 0) {
      return (
        <div className="fnote" style={pad}>
          (비어 있음)
        </div>
      );
    }
    return (
      <>
        {d.items.map((x) => {
          const rowPad = { paddingLeft: 6 + depth * 14 };
          if (x.dir) {
            const isOpen = st.expanded.has(x.path);
            return (
              <Fragment key={x.path}>
                <div className="fr d" data-dir={x.path} style={rowPad} title={x.path}>
                  <span className="cv">{isOpen ? '▾' : '▸'}</span>
                  <span className="nm">{x.name}</span>
                  {dirs.has(x.path) ? <span className="chd" /> : null}
                </div>
                {isOpen ? walk(x.path, depth + 1) : null}
              </Fragment>
            );
          }
          const k = changed.get(x.path);
          return (
            <div key={x.path} className={`fr${x.path === st.file ? ' sel' : ''}`} data-file={x.path} style={rowPad} title={x.path}>
              <span className="cv" />
              <span className="nm">{x.name}</span>
              {k !== undefined ? <span className={`chd ${k}`} title={k === 'A' ? '이번에 새로 생김' : '이번에 수정됨'} /> : null}
            </div>
          );
        })}
        {d.more ? (
          <div className="fnote" style={pad}>
            … 항목이 많아 일부만 표시
          </div>
        ) : null}
      </>
    );
  };
  return (
    <div className="ftree" onClick={onPick}>
      {walk('', 0)}
    </div>
  );
}

export function FilePanel({
  ws,
  panel,
  changed,
  pop,
  fmax,
  onMax,
  onPop,
  onClose,
  onFind,
}: {
  readonly ws: number | null;
  readonly panel: FilePanelApi;
  readonly changed: ReadonlyMap<string, ChangeKind>;
  /** 별도 창(크게·떼기·닫기 버튼이 없다) */
  readonly pop: boolean;
  readonly fmax: boolean;
  readonly onMax: () => void;
  readonly onPop: () => void;
  readonly onClose: () => void;
  readonly onFind: () => void;
}) {
  const { st } = panel;
  const p = st.file;
  const modes = p === null ? [] : fileModes(p, st.data, st.turn);
  // 고를 수 있는 탭에 지금 보기가 없으면 첫 탭으로 보인다(첫 탭은 「이 요청의 변경」·미리보기·원문 — 따로 읽을 것이 없다)
  const mode =
    (st.data?.text !== undefined || st.err !== null) && modes.length > 0 && !modes.some((m) => m[0] === st.mode)
      ? (modes[0]?.[0] ?? st.mode)
      : st.mode;
  const [dir, name] = p === null ? ['', ''] : splitPath(p);
  const d = st.data;
  const tip: Partial<Record<ViewMode, string>> = {
    diff: '마지막 커밋과 비교(git 저장소일 때)',
    turn: '이 요청이 이 파일을 바꾼 내용(요청 전 → 요청 후)',
  };

  const onTreeClick = (e: MouseEvent) => {
    const r = e.target instanceof Element ? e.target.closest('.fr') : null;
    if (!(r instanceof HTMLElement)) {
      return;
    }
    if (r.dataset.dir !== undefined) {
      panel.toggleDir(r.dataset.dir);
    } else if (r.dataset.file !== undefined) {
      panel.openFile(r.dataset.file);
    }
  };
  // 문서 미리보기의 파일 링크(data-open — mdDoc 이 만든 것): 그 파일을 연다
  const onViewClick = (e: MouseEvent) => {
    const a = e.target instanceof Element ? e.target.closest('[data-open]') : null;
    if (a instanceof HTMLElement && a.dataset.open !== undefined) {
      e.preventDefault();
      panel.openFile(a.dataset.open);
    }
  };
  const viewRef = useRef<HTMLDivElement>(null);
  // 다른 파일을 열면 맨 위부터
  useEffect(() => {
    viewRef.current?.scrollTo(0, 0);
  }, [p, mode]);

  return (
    <aside className={`wfiles${st.treePin ? ' pin' : st.treeOpen ? ' treeopen' : ''}`}>
      <div className="fbar">
        <button
          type="button"
          className={`icon-btn${st.treePin || st.treeOpen ? ' on' : ''}`}
          onClick={() => panel.toggleTree()}
          title="폴더 트리 — 파일을 선택하면 닫힙니다(트리 안의 핀으로 옆에 고정)"
        >
          <ListTree />
        </button>
        <div
          className="fp"
          onClick={() => panel.toggleTree(true)}
          title={p === null ? '' : p + (d !== null ? `\n${(d.size / 1024).toFixed(1)} KB · ${fmt(d.mtime)} 수정` : '')}
        >
          {p === null ? null : (
            <>
              {dir}
              <b>{name}</b>
            </>
          )}
        </div>
        {modes.length > 0 ? (
          <div className="seg">
            {modes.map(([m, label]) => (
              <button type="button" key={m} className={`tab${m === mode ? ' sel' : ''}`} title={tip[m]} onClick={() => panel.setMode(m)}>
                {label}
              </button>
            ))}
          </div>
        ) : null}
        {pop ? null : (
          <>
            <button
              type="button"
              className={`icon-btn${fmax ? ' on' : ''}`}
              onClick={onMax}
              title="파일만 크게 보기 / 대화와 나란히 (Alt+Shift+P)"
            >
              <Maximize />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={onPop}
              title="파일 보기를 별도 창으로 열기(다른 모니터에 두고 대화와 나란히)"
            >
              <Ext size={15} />
            </button>
            <button type="button" className="icon-btn" onClick={onClose} title="파일 패널 닫기 (Alt+P)">
              <X />
            </button>
          </>
        )}
      </div>
      <div className="fbody">
        <div className="ftw">
          <div className="fth">
            <button type="button" className="fq" onClick={onFind} title="파일 이름으로 찾기">
              <Search size={14} />
              <span>파일 검색</span>
              <kbd>Ctrl+P</kbd>
            </button>
            <button type="button" className="icon-btn" onClick={panel.reload} title="새로 읽기">
              <Refresh />
            </button>
            <button
              type="button"
              className={`icon-btn${st.treePin ? ' on' : ''}`}
              onClick={panel.togglePin}
              title="트리를 옆에 고정 / 고정 풀기"
            >
              <Pin />
            </button>
          </div>
          {ws === null ? null : <Tree st={st} changed={changed} onPick={onTreeClick} />}
        </div>
        <div
          className="fview"
          ref={viewRef}
          onClick={onViewClick}
          // 겹쳐 뜬 트리는 바깥(파일)을 누르면 닫힌다
          onMouseDown={() => {
            if (st.treeOpen && !st.treePin && st.file !== null) {
              panel.toggleTree(false);
            }
          }}
        >
          {ws === null ? null : <View ws={ws} st={{ ...st, mode }} />}
        </div>
      </div>
    </aside>
  );
}
