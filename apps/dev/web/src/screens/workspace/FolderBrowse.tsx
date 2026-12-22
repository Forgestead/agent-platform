import type { WorkspaceBrowse, WorkspaceViewError } from '@api/workspace.ts';

import { Folder } from '../../ui/icons.tsx';
import { browseSelectable } from './view.ts';

/** 폴더 찾아보기: 서버가 이 PC 의 폴더를 한 단계씩 보여 준다. */
export function FolderBrowse({
  browse,
  current,
  onGo,
  onPick,
}: {
  /** 지금 보는 폴더(null 이면 읽는 중) */
  readonly browse: WorkspaceBrowse | WorkspaceViewError | null;
  /** 고치는 작업 공간의 폴더(새로 추가할 때는 null) */
  readonly current: string | null;
  readonly onGo: (dir: string) => void;
  readonly onPick: () => void;
}) {
  const b = browse !== null && !('ok' in browse) ? browse : null;
  const selectable = b !== null && browseSelectable(b.selectable, b.dir, current);
  return (
    <div
      className="brw"
      onClick={(e) => {
        const g = e.target instanceof Element ? e.target.closest('[data-go]') : null;
        if (g instanceof HTMLElement && g.dataset.go !== undefined) {
          onGo(g.dataset.go);
        }
      }}
    >
      <div className="bsc">
        {b === null
          ? null
          : [
              ...b.shortcuts.map((s) => (
                <span key={`s:${s.path}`} className="chip" data-go={s.path} title={s.path}>
                  {s.name}
                </span>
              )),
              ...(b.roots.length > 1
                ? b.roots.map((r) => (
                    <span key={`r:${r}`} className="chip" data-go={r}>
                      {r.replace(/[\\/]$/, '')}
                    </span>
                  ))
                : []),
            ]}
      </div>
      <div className="bcr">
        {b?.crumbs.map((c, i) => (
          <span key={c.path}>
            {i > 0 ? <i>›</i> : null}
            <a data-go={c.path}>{c.name.replace(/[\\/]$/, '') || '/'}</a>
          </span>
        ))}
      </div>
      <div className="bls">
        {browse === null ? (
          <div className="bnone">불러오는 중…</div>
        ) : 'ok' in browse ? (
          <div className="bnone">{browse.result}</div>
        ) : (
          <>
            {browse.parent !== null ? (
              <div className="bd up" data-go={browse.parent}>
                <Folder size={15} />
                <span>.. (상위 폴더)</span>
              </div>
            ) : null}
            {browse.items.length > 0 ? (
              browse.items.map((x) => (
                <div key={x.path} className="bd" data-go={x.path} title={x.path}>
                  <Folder size={15} />
                  <span>{x.name}</span>
                  {x.git ? (
                    <span className="badge gray" style={{ flex: 'none' }}>
                      git
                    </span>
                  ) : null}
                </div>
              ))
            ) : (
              <div className="bnone">하위 폴더가 없습니다. 이 폴더를 쓰려면 아래 「이 폴더 선택」을 누르세요.</div>
            )}
            {browse.more ? <div className="bnone">… 폴더가 많아 일부만 표시합니다. 경로를 위 칸에 붙여 넣어도 됩니다.</div> : null}
          </>
        )}
      </div>
      <div className="bft">
        <span className={`bi${selectable ? '' : ' no'}`}>
          {b === null ? null : b.missing !== undefined ? (
            <span>없는 경로라 기본 위치를 보여 줍니다: {b.missing}</span>
          ) : selectable ? (
            <>
              <span>지금 위치를 등록합니다</span>
              {b.git ? <span className="badge gray">git 저장소</span> : null}
              {b.claudeMd ? <span className="badge gray">CLAUDE.md 있음</span> : null}
            </>
          ) : (
            <span>{b.reason ?? ''}</span>
          )}
        </span>
        <button type="button" className="btn sm primary" disabled={!selectable} onClick={onPick}>
          이 폴더 선택
        </button>
      </div>
    </div>
  );
}
