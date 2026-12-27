import type { ReferenceTextView } from '@api/views.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { mdLite } from '@forgestead/ui/md-lite.ts';
import { useEffect, useState } from 'react';

import { api, errorText, isAbort } from '../../lib/api.ts';
import { Skeleton } from '../../ui/bits.tsx';
import { Modal } from '../../ui/Modal.tsx';

/** 「본문 보기」: PDF 에서 쪽마다 뽑은 본문과, 기록한 인용문을 자동으로 맞춰 본 결과. */
export function PaperText({ id, onClose }: { readonly id: number; readonly onClose: () => void }) {
  const [view, setView] = useState<ReferenceTextView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const c = new AbortController();
    api.references
      .text(id, c.signal)
      .then(setView)
      .catch((e: unknown) => {
        if (!isAbort(e)) {
          setError(errorText(e));
        }
      });
    return () => c.abort();
  }, [id]);
  const ready = view !== null && view.pages.length > 0;
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={view?.title ?? '본문'}
      footer={
        <>
          {ready ? (
            <a className="btn" href={appUrl(api.references.textUrl(id))}>
              Markdown 다운로드
            </a>
          ) : null}
          <button type="button" className="btn primary" onClick={onClose}>
            닫기
          </button>
        </>
      }
    >
      {error !== null ? (
        <div className="callout err">본문을 불러오지 못했습니다: {error}</div>
      ) : view === null ? (
        <Skeleton lines={8} />
      ) : !ready ? (
        <div className="callout info">본문이 없습니다. {view.note}</div>
      ) : (
        <>
          <p className="hint">PDF에서 자동으로 변환한 본문입니다. 표와 수식은 깨질 수 있으니 PDF에서 확인하세요.</p>
          <QuoteCheck quotes={view.quotes} />
          <div className="ptext" tabIndex={0}>
            {view.pages.map((p) => (
              <section key={p.page}>
                <div className="ptext-no">
                  {p.page}쪽{p.table ? <span className="chip sm">표</span> : null}
                  {p.math ? <span className="chip sm">수식</span> : null}
                </div>
                <div className="md" dangerouslySetInnerHTML={{ __html: mdLite(p.text) }} />
              </section>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}

function QuoteCheck({ quotes }: { readonly quotes: ReferenceTextView['quotes'] }) {
  const { total, missed } = quotes;
  if (total === 0) {
    return null;
  }
  if (missed.length === 0) {
    return <p className="hint">기록한 인용문 {total}개가 모두 적힌 쪽에 있습니다.</p>;
  }
  return (
    <details className="fold ptext-miss">
      <summary>
        기록한 인용문 {total}개 중 {missed.length}개를 적힌 쪽에서 찾지 못했습니다
      </summary>
      <ul className="fold-body">
        {missed.map((m, i) => (
          <li key={i}>
            「{m.quote}」 ({m.page === null ? '쪽 없음' : `${m.page}쪽`}
            {m.foundOn.length === 0 ? ', PDF에서 확인 필요' : `, 본문에서는 ${m.foundOn.join(', ')}쪽`})
          </li>
        ))}
      </ul>
    </details>
  );
}
