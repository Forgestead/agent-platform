import type { GitDiffResult, TurnDiffResult } from '@api/workspace.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { type ReactNode, useMemo } from 'react';

import { api } from '../../lib/api.ts';
import { mdDocCached } from './md-doc.ts';
import { isErr, type Loaded, type PanelState } from './use-file-panel.ts';
import { diffRows, dirOf } from './view-files.ts';

/** 파일 패널의 보기: 원문, 미리보기, git 변경분, 그 요청의 변경. */

const Empty = ({ children }: { readonly children: ReactNode }) => (
  <div className="fempty">
    <div>{children}</div>
  </div>
);

function DiffView({ d }: { readonly d: Loaded<GitDiffResult> | Loaded<TurnDiffResult> | null }) {
  if (d === null) {
    return <Empty>불러오는 중…</Empty>;
  }
  if (isErr(d)) {
    return <Empty>{d.result}</Empty>;
  }
  if (d.git !== true) {
    return (
      <Empty>
        이 폴더는 git 저장소가 아니어서(또는 아직 커밋이 없어서) 변경분을 비교할 수 없습니다.
        <br />
        바뀐 파일 목록은 답변 아래에 표시됩니다.
      </Empty>
    );
  }
  if (!d.diff?.trim()) {
    return (
      <Empty>
        {'untracked' in d && d.untracked === true
          ? '새 파일입니다(아직 커밋된 적 없음) — 전체가 새 내용입니다. 「원문」에서 보세요.'
          : '마지막 커밋과 같습니다(변경 없음).'}
      </Empty>
    );
  }
  const rows = diffRows(d.diff);
  return (
    <div className="fdiff">
      {rows.length === 0 ? (
        <div className="m">표시할 줄이 없습니다(바이너리이거나 내용 변경 없음)</div>
      ) : (
        rows.map((r, i) => (
          // 줄은 순서가 곧 정체다(diff 가 바뀌면 통째로 다시 그린다) — 그래서 key 가 줄 번호다
          <div key={i} className={r.k === '' ? undefined : r.k}>
            {r.text || ' '}
          </div>
        ))
      )}
      {d.truncated === true ? <div className="m">… 변경분이 길어 여기까지만 표시합니다</div> : null}
    </div>
  );
}

function TurnDiffView({ d }: { readonly d: Loaded<TurnDiffResult> | null }) {
  if (d !== null && !isErr(d) && !d.diff?.trim()) {
    return <Empty>내용은 그대로입니다(수정 시각만 바뀌었거나 텍스트 파일이 아님).</Empty>;
  }
  const kind =
    d !== null && !isErr(d)
      ? d.kind === 'A'
        ? '이 요청에서 새로 만든 파일입니다.'
        : d.kind === 'D'
          ? '이 요청에서 삭제한 파일입니다.'
          : ''
      : '';
  return (
    <>
      {kind !== '' ? (
        <div className="fdiff" style={{ paddingBottom: 0 }}>
          <div className="m">{kind}</div>
        </div>
      ) : null}
      <DiffView d={d} />
    </>
  );
}

function Source({ text }: { readonly text: string }) {
  const ln = useMemo(() => {
    const n = text.split('\n').length;
    let s = '';
    for (let i = 1; i <= n; i++) {
      s += `${i}\n`;
    }
    return s;
  }, [text]);
  return (
    <div className="fsrc">
      <pre className="ln">{ln}</pre>
      <pre className="cd">{text}</pre>
    </div>
  );
}

export function View({ ws, st }: { readonly ws: number; readonly st: PanelState }) {
  const p = st.file;
  const d = st.data;
  if (p === null) {
    return (
      <div className="fempty" style={{ paddingLeft: 'min(340px, 50%)' }}>
        <div>
          폴더 트리에서 파일을 선택하거나 <b>Ctrl+P</b>로 이름을 찾으세요.
          <br />
          답변 아래의 「바뀐 파일」을 눌러도 여기에 열립니다.
        </div>
      </div>
    );
  }
  if (st.mode === 'turn' && st.turn !== null) {
    return <TurnDiffView d={st.tdiff} />; // 지워진 파일도 이 요청의 변경은 볼 수 있다
  }
  if (st.err !== null) {
    return <Empty>{st.err}</Empty>;
  }
  if (d === null) {
    return <Empty>불러오는 중…</Empty>;
  }
  if (d.image === true) {
    return (
      <div className="fimg">
        <img src={appUrl(api.workspace.rawUrl(ws, p, d.mtime))} alt={d.name} />
      </div>
    );
  }
  if (d.tooBig === true) {
    return <Empty>파일이 커서({(d.size / 1048576).toFixed(1)} MB) 여기서는 열지 않습니다.</Empty>;
  }
  if (d.binary === true || d.text === undefined) {
    return <Empty>텍스트 파일이 아니어서 내용을 표시할 수 없습니다.</Empty>;
  }
  if (st.mode === 'diff') {
    return <DiffView d={st.diff} />;
  }
  if (st.mode === 'preview') {
    // mdDoc 은 모든 글을 이스케이프하고, 속성은 정해진 것만 만든다(md-doc.ts 의 설명·web/test/workspace.test.ts)
    return (
      <div
        className="doc"
        dangerouslySetInnerHTML={{ __html: mdDocCached(d.text, dirOf(p), ws, (path) => api.workspace.rawUrl(ws, path)) }}
      />
    );
  }
  return <Source text={d.text} />;
}
