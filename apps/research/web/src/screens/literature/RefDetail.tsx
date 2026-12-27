import type { ReferenceView } from '@api/views.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { mdLite } from '@forgestead/ui/md-lite.ts';
import { useEffect, useRef, useState } from 'react';

import { api, errorText, isAbort } from '../../lib/api.ts';
import { copyText } from '../../lib/clipboard.ts';
import { useLiveMessage } from '../../lib/events.ts';
import { ago, fullTime } from '../../lib/format.ts';
import { app } from '../../lib/store.ts';
import { Skeleton } from '../../ui/bits.tsx';
import { Doc, External, Link, Refresh, Trash, Upload, Warn } from '../../ui/icons.tsx';
import { MemoBox } from '../../ui/MemoBox.tsx';
import { confirmAsk } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';
import { PaperText } from './PaperText.tsx';

/**
 * 서재 줄을 펼친 곳: 논문 노트(마크다운 간단 렌더, 없으면 분석 기록을 항목별로), 서지 정보, 키워드·지표,
 * 실패·링크만 이유, BibTeX(펴 보기, 복사), PDF 열기, 원문, 다시 분석, 지우기.
 */
export function RefDetail({
  projectId,
  r,
  onRemoved,
}: {
  readonly projectId: number;
  readonly r: ReferenceView;
  readonly onRemoved: () => void;
}) {
  const [note, setNote] = useState<string | null | undefined>(undefined);
  const [noteErr, setNoteErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const pdfInput = useRef<HTMLInputElement>(null);

  const loadNote = (signal?: AbortSignal) => {
    api.references
      .note(r.id, signal)
      .then((v) => {
        setNote(v.text);
        setNoteErr(null);
      })
      .catch((e: unknown) => {
        if (!isAbort(e)) {
          setNoteErr(errorText(e));
          setNote(null);
        }
      });
  };

  // 분석이 끝나 상태가 바뀌면 노트를 다시 읽는다
  useEffect(() => {
    const c = new AbortController();
    loadNote(c.signal);
    return () => c.abort();
  }, [r.id, r.status]);

  useLiveMessage((m) => {
    if (m.type === 'record' && m.kind === 'reference' && m.id === r.id) {
      loadNote();
    }
  });

  const reanalyze = async () => {
    setBusy(true);
    try {
      await api.references.analyze(r.id);
      void app.loadActive();
      toast(`「${r.title}」 다시 분석을 요청했습니다.`, 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  const attach = async (file: File) => {
    setBusy(true);
    try {
      await api.references.attach(r.id, file);
      void app.loadActive();
      toast(`「${r.title}」에 PDF를 추가하고 분석을 요청했습니다.`, 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const yes = await confirmAsk({
      title: '참고 문헌 삭제',
      body: (
        <>
          <p>
            서재에서 이 문헌을 삭제합니다: 「<b>{r.title}</b>」. 분석 기록과 비교 기록도 함께 삭제되고, 노트와 <code>references.bib</code>는
            다시 씁니다.
          </p>
          {r.file === null ? null : (
            <p className="hint">
              PDF 파일 <code>{r.file}</code>는 폴더에 남습니다. 다시 넣으려면 「폴더 스캔」을 누르세요.
            </p>
          )}
        </>
      ),
      ok: '삭제',
      danger: true,
    });
    if (!yes) {
      return;
    }
    try {
      await api.references.remove(r.id);
      onRemoved();
      toast('참고 문헌을 삭제했습니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };

  const copyBib = async () => {
    const ok = await copyText(r.bibtex);
    toast(
      ok ? `BibTeX를 복사했습니다(인용 키 ${r.key}).` : '복사하지 못했습니다. 아래 「BibTeX」를 펴서 직접 선택하세요.',
      ok ? 'ok' : 'err',
    );
  };

  const a = r.analysis;
  // NEW 는 분석 작업이 줄 서 있는 상태다(PDF 를 넣거나 다시 분석을 누르면 서버가 NEW 로 두고 접수한다)
  const analyzing = r.status === 'ANALYZING' || (r.status === 'NEW' && r.file !== null);
  return (
    <div className="refd">
      <div className="refd-main">
        {r.status === 'FAILED' || r.status === 'LINK_ONLY' ? (
          <div className={`callout ${r.status === 'FAILED' ? 'err' : 'info'}`}>
            <span className="ic">
              <Warn size={14} />
            </span>
            <span>
              <b>{r.status === 'FAILED' ? '분석하지 못했습니다.' : 'PDF 없이 링크만 추가했습니다.'}</b> {r.note ?? ''}
              {r.status === 'LINK_ONLY' ? ' 원문에서 PDF를 다운로드해 아래 「PDF 추가」로 올리면 분석합니다.' : null}
            </span>
          </div>
        ) : null}
        <div className="refd-h">
          <Doc size={14} /> 논문 노트
        </div>
        {note === undefined ? (
          <Skeleton lines={4} />
        ) : note !== null && note.trim() !== '' ? (
          <div className="md refd-note" dangerouslySetInnerHTML={{ __html: mdLite(note) }} />
        ) : a !== null ? (
          <dl className="refd-fields">
            <dt>문제</dt>
            <dd>{a.problem || '–'}</dd>
            <dt>방법</dt>
            <dd>{a.method || '–'}</dd>
            <dt>데이터</dt>
            <dd>{a.data || '–'}</dd>
            <dt>주요 결과</dt>
            <dd>{a.results || '–'}</dd>
            <dt>한계</dt>
            <dd>{a.limitations || '–'}</dd>
          </dl>
        ) : (
          <div className="hint">
            {noteErr !== null
              ? `노트를 불러오지 못했습니다: ${noteErr}`
              : r.status === 'ANALYZING'
                ? 'Claude가 이 논문을 분석하고 있습니다. 끝나면 노트가 여기에 나타납니다.'
                : r.status === 'NEW'
                  ? '분석을 기다리고 있습니다. 작업 큐(오른쪽 위)에서 순서를 볼 수 있습니다.'
                  : '아직 노트가 없습니다.'}
          </div>
        )}
      </div>
      <aside className="refd-side">
        <dl className="refd-meta">
          <dt>저자</dt>
          <dd>{r.authors.length === 0 ? '–' : r.authors.join(', ')}</dd>
          <dt>출처</dt>
          <dd>
            {r.venue ?? '–'}
            {r.year === null ? '' : ` (${r.year})`}
          </dd>
          <dt>인용 키</dt>
          <dd className="mono">{r.key}</dd>
          {r.file === null ? null : (
            <>
              <dt>파일</dt>
              <dd className="mono">{r.file}</dd>
            </>
          )}
          <dt>추가한 날</dt>
          <dd title={fullTime(r.createdAt)}>
            {ago(r.createdAt)}, {r.addedBy === 'SEARCH' ? '검색 후보에서' : '직접'}
          </dd>
        </dl>
        {a !== null && a.keywords.length > 0 ? (
          <div className="refd-block">
            <div className="refd-l">키워드</div>
            <div className="chips">
              {a.keywords.map((k) => (
                <span key={k} className="chip sm">
                  {k}
                </span>
              ))}
            </div>
          </div>
        ) : null}
        {a !== null && a.metrics.length > 0 ? (
          <div className="refd-block">
            <div className="refd-l">논문의 지표</div>
            <table className="tbl mini">
              <tbody>
                {a.metrics.map((m, i) => (
                  <tr key={`${m.name}-${i}`}>
                    <td>{m.name}</td>
                    <td className="num">{m.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        <details className="fold refd-bib">
          <summary>BibTeX</summary>
          <pre className="fold-body term" tabIndex={0}>
            {r.bibtex}
          </pre>
        </details>
        <MemoBox id={`ref-memo-${r.id}`} memo={r.memo} onSave={(memo) => api.references.memo(r.id, memo)} />
        <div className="refd-actions">
          <button type="button" className="btn sm" onClick={() => void copyBib()} title="이 문헌의 BibTeX 항목을 클립보드에 복사합니다">
            <Doc /> BibTeX 복사
          </button>
          {r.file !== null ? null : (
            <>
              <button type="button" className="btn sm" onClick={() => pdfInput.current?.click()} disabled={busy}>
                <Upload /> PDF 추가
              </button>
              <input
                ref={pdfInput}
                type="file"
                accept=".pdf,application/pdf"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file !== undefined) {
                    void attach(file);
                  }
                }}
              />
            </>
          )}
          {r.file === null ? null : (
            <a className="btn sm" href={appUrl(api.fileUrl(projectId, r.file))} target="_blank" rel="noopener noreferrer">
              <External /> PDF 열기
            </a>
          )}
          {r.file === null ? null : (
            <button type="button" className="btn sm" onClick={() => setReading(true)} title="PDF에서 변환한 본문을 쪽마다 봅니다">
              <Doc /> 본문 보기
            </button>
          )}
          {r.url === null ? null : (
            <a className="btn sm" href={r.url} target="_blank" rel="noopener noreferrer">
              <Link /> 원문
            </a>
          )}
          <button
            type="button"
            className="btn sm"
            onClick={() => void reanalyze()}
            disabled={busy || r.file === null || analyzing}
            title={
              r.file === null
                ? 'PDF가 없는 참고 문헌(링크만)은 분석할 수 없습니다'
                : analyzing
                  ? '이미 분석 중이거나 대기 중입니다'
                  : 'Claude가 이 PDF를 다시 읽고 분석합니다'
            }
          >
            {busy || analyzing ? <span className="spin" aria-hidden="true" /> : <Refresh />}{' '}
            {r.status === 'ANALYZING' ? '분석 중' : r.status === 'NEW' && r.file !== null ? '분석 대기' : '다시 분석'}
          </button>
          <button type="button" className="btn sm danger" onClick={() => void remove()}>
            <Trash /> 삭제
          </button>
        </div>
        {r.file === null ? <div className="hint">PDF를 추가하면 분석하고 본문을 볼 수 있습니다.</div> : null}
        {reading ? <PaperText id={r.id} onClose={() => setReading(false)} /> : null}
      </aside>
    </div>
  );
}
