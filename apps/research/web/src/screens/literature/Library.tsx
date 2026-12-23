import type { ReferenceView } from '@api/views.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { type DragEvent, Fragment, useEffect, useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { flash, useFlash } from '../../lib/flash.ts';
import { authorsText } from '../../lib/format.ts';
import type { Resource } from '../../lib/resource.ts';
import { setQuery } from '../../lib/router.ts';
import { app } from '../../lib/store.ts';
import { clampStyle, Empty, ReferenceBadge, Skeleton } from '../../ui/bits.tsx';
import { Book, ChevronRight, Download, Folder, Upload } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';
import { AddByAddress } from './AddByAddress.tsx';
import { RefDetail } from './RefDetail.tsx';
import { droppedFiles, useUploader } from './upload.ts';

type Sort = 'recent' | 'year' | 'title';

/**
 * 「서재」 표: 논문마다 한 줄(제목·연도·방법·데이터·주요 결과·한계·분석 상태). 줄을 펼치면 노트와 PDF 열기·다시 분석·지우기.
 * PDF 는 끌어 놓거나 골라서 올린다(여러 개면 한 파일씩). `references/` 에 직접 넣은 것은 「폴더 훑기」로 등록한다.
 * 「.bib 내려받기」는 참고 문헌 전부의 BibTeX 를 파일 하나로 받는다(원고에 붙일 때).
 */
export function Library({
  projectId,
  root,
  refs,
  focusId,
}: {
  readonly projectId: number;
  readonly root: string;
  readonly refs: Resource<ReferenceView[]>;
  readonly focusId: number | null;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const [sort, setSort] = useState<Sort>('recent');
  const [drag, setDrag] = useState(false);
  const [scanning, setScanning] = useState(false);
  const dragDepth = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const { progress, upload } = useUploader(projectId, refs.reload);
  const flashOn = useFlash(['reference']);

  // 발견 카드 등에서 `?ref=` 로 오면 그 줄을 펴고 보이게 한다
  useEffect(() => {
    if (focusId === null || refs.data === null || !refs.data.some((r) => r.id === focusId)) {
      return;
    }
    setExpanded((s) => (s.has(focusId) ? s : new Set([...s, focusId])));
    requestAnimationFrame(() => {
      document.getElementById(`ref-${focusId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      flash('reference', focusId);
    });
  }, [focusId, refs.data]);

  const toggle = (id: number) => {
    const next = new Set(expanded);
    if (next.has(id)) {
      next.delete(id);
      if (focusId === id) {
        setQuery({ ref: null });
      }
    } else {
      next.add(id);
    }
    setExpanded(next);
  };

  const scan = async () => {
    setScanning(true);
    try {
      const r = await api.references.scan(projectId);
      refs.reload();
      void app.loadActive();
      toast(
        r.added.length === 0
          ? 'references/ 폴더에 새 PDF 가 없습니다.'
          : `references/ 폴더에서 PDF ${r.added.length}개를 찾아 넣었습니다. Claude 가 하나씩 분석합니다.`,
        r.added.length === 0 ? 'info' : 'ok',
      );
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setScanning(false);
    }
  };

  const onDragEnter = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) {
      return;
    }
    e.preventDefault();
    dragDepth.current++;
    setDrag(true);
  };
  const onDragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) {
      setDrag(false);
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDrag(false);
    void upload(droppedFiles(e.dataTransfer));
  };

  const list = sorted(refs.data ?? [], sort);
  const busy = progress !== null;

  return (
    <section
      className={`card lib${drag ? ' dragging' : ''}${flashOn ? ' flash' : ''}`}
      aria-label="서재"
      onDragEnter={onDragEnter}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="toolbar">
        <button type="button" className="btn primary sm" onClick={() => fileInput.current?.click()} disabled={busy}>
          <Upload size={14} /> PDF 올리기
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".pdf,application/pdf"
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            void upload(files);
          }}
        />
        <button
          type="button"
          className="btn sm"
          onClick={() => void scan()}
          disabled={scanning || busy}
          title="references/ 폴더에 직접 넣은 PDF 를 찾아 등록합니다"
        >
          {scanning ? <span className="spin" aria-hidden="true" /> : <Folder size={14} />} 폴더 훑기
        </button>
        <AddByAddress projectId={projectId} onAdded={refs.reload} />
        <span className="sp" />
        {list.length > 0 ? (
          <a
            className="btn sm"
            href={appUrl(api.bibUrl(projectId))}
            download
            title={`참고 문헌 ${list.length}편의 BibTeX 를 <프로젝트 이름>.bib 파일로 받습니다`}
          >
            <Download size={14} /> .bib 내려받기
          </a>
        ) : null}
        {list.length > 1 ? (
          <>
            <label className="sr-only" htmlFor={`lib-sort-${projectId}`}>
              정렬
            </label>
            <select id={`lib-sort-${projectId}`} className="in sm lib-sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              <option value="recent">최근 넣은 순</option>
              <option value="year">연도 최신순</option>
              <option value="title">제목순</option>
            </select>
          </>
        ) : null}
      </div>

      {progress === null ? null : (
        <div className="upbar" role="status" aria-live="polite">
          <span className="spin" aria-hidden="true" />
          <span className="up-t">
            올리는 중 {progress.done + 1}/{progress.total}: <b>{progress.current}</b>
          </span>
          <span className="up-track" aria-hidden="true">
            <span style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </span>
        </div>
      )}

      {refs.data === null ? (
        refs.error === null ? (
          <Skeleton lines={5} />
        ) : (
          <div className="callout err">서재를 읽지 못했습니다: {refs.error}</div>
        )
      ) : list.length === 0 ? (
        <Empty icon={<Book size={22} />} title="아직 참고 문헌이 없습니다">
          <p>
            읽어야 할 논문 PDF 를 넣으면 Claude 가 한 편씩 읽고 문제·방법·데이터·결과·한계를 표로 정리하고, 논문 노트와 BibTeX 를 만듭니다.
          </p>
          <ol>
            <li>
              위 <b>PDF 올리기</b>를 누르거나 PDF 를 이 칸에 끌어 놓습니다(여러 개 가능, 한 개 100MB 까지).
            </li>
            <li>
              또는 연구 폴더의 <code>references/</code> 에 PDF 를 직접 복사한 뒤 <b>폴더 훑기</b>를 누릅니다.
              {root === '' ? null : (
                <>
                  <br />
                  <code className="mono">{root}/references/</code>
                </>
              )}
            </li>
            <li>
              「검색」 탭에서 키워드로 찾은 후보를 <b>추가</b>해도 서재에 들어옵니다.
            </li>
            <li>
              위 칸에 arXiv 번호나 DOI 를 적고 <b>주소로 추가</b>를 누르면 서지 정보를 찾아 PDF 를 받아 넣습니다.
            </li>
          </ol>
        </Empty>
      ) : (
        <div className="tscroll">
          <table className="tbl reftbl">
            <thead>
              <tr>
                <th className="c-title">제목</th>
                <th className="c-year num">연도</th>
                <th className="c-opt">방법</th>
                <th className="c-opt">데이터</th>
                <th>주요 결과</th>
                <th className="c-opt">한계</th>
                <th className="c-st">분석 상태</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <Fragment key={r.id}>
                  <RefRow r={r} open={expanded.has(r.id)} onToggle={() => toggle(r.id)} />
                  {expanded.has(r.id) ? (
                    <tr className="ref-detail-row" id={`ref-detail-${r.id}`}>
                      <td colSpan={7}>
                        <RefDetail projectId={projectId} r={r} onRemoved={refs.reload} />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {drag ? (
        <div className="dropzone" aria-hidden="true">
          <Upload size={28} />
          <b>여기에 놓으면 서재에 올립니다</b>
          <span>PDF 만, 한 파일씩 순서대로 올립니다</span>
        </div>
      ) : null}
    </section>
  );
}

function RefRow({ r, open, onToggle }: { readonly r: ReferenceView; readonly open: boolean; readonly onToggle: () => void }) {
  const flashOn = useFlash([`reference:${r.id}`]);
  const a = r.analysis;
  // 긴 글은 3줄에서 접는다(전체는 마우스를 올리거나 줄을 펴서 읽는다)
  const cell = (text: string | undefined) =>
    text === undefined || text.trim() === '' ? (
      <span className="muted">–</span>
    ) : (
      <span className="clamp" style={clampStyle(3)} title={text.length > 60 ? text : undefined}>
        {text}
      </span>
    );
  return (
    <tr id={`ref-${r.id}`} className={`ref-row${open ? ' open' : ''}${flashOn ? ' flash-row' : ''}`} onClick={onToggle}>
      <td className="c-title">
        <button
          type="button"
          className="ref-toggle"
          aria-expanded={open}
          aria-controls={`ref-detail-${r.id}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggle();
          }}
        >
          <span className="chev" aria-hidden="true">
            <ChevronRight size={13} />
          </span>
          <span className="ref-t">
            <span className="ref-title">{r.title}</span>
            <span className="ref-sub">
              {authorsText(r.authors)}
              {r.venue === null ? '' : `${r.authors.length > 0 ? ' · ' : ''}${r.venue}`}
              {r.addedBy === 'SEARCH' ? <span className="chip sm info">검색으로 추가</span> : null}
            </span>
          </span>
        </button>
      </td>
      <td className="c-year num">{r.year ?? <span className="muted">–</span>}</td>
      <td className="c-opt">{cell(a?.method)}</td>
      <td className="c-opt">{cell(a?.data)}</td>
      <td>{cell(a?.results)}</td>
      <td className="c-opt">{cell(a?.limitations)}</td>
      <td className="c-st">
        <ReferenceBadge status={r.status} />
        {/* DONE 의 메모는 「다시 분석하지 못해 앞 분석을 그대로 둡니다」와 「노트와 bib 를 쓰지 못했습니다」뿐이다(문제 없이 끝난 분석은 메모를 지운다) */}
        {r.note !== null && (r.status === 'FAILED' || r.status === 'LINK_ONLY' || r.status === 'DONE') ? (
          <span className="st-why clamp" style={clampStyle(2)} title={r.note}>
            {r.note}
          </span>
        ) : null}
      </td>
    </tr>
  );
}

function sorted(list: readonly ReferenceView[], sort: Sort): ReferenceView[] {
  const out = [...list];
  if (sort === 'recent') {
    out.sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
  } else if (sort === 'year') {
    out.sort((a, b) => (b.year ?? -1) - (a.year ?? -1) || a.title.localeCompare(b.title));
  } else {
    out.sort((a, b) => a.title.localeCompare(b.title));
  }
  return out;
}
