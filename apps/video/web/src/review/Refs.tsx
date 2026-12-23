import type { PageRef } from '@api/stage-data.ts';
import { appUrl } from '@forgestead/contract/base.ts';

import { fileUrl } from '../lib/api.ts';
import { useReview } from './review-context.tsx';

/** 자료 출처 칩(`a.pdf p.3`, `deck.pptx 슬라이드 2`). 누르면 새 탭에서 연다 — PDF 는 그 쪽으로, PPTX 는 서버가 뽑은 글로. */
export function Refs({ refs }: { readonly refs: readonly PageRef[] }) {
  const review = useReview();
  if (refs.length === 0) {
    return null;
  }
  return (
    <div className="refs">
      {refs.map((r, i) => {
        const file = review.assetNames.get(r.assetId);
        if (file === undefined) {
          return (
            <span key={i} className="chip" title="삭제한 자료">
              자료 #{r.assetId}
            </span>
          );
        }
        const lower = file.toLowerCase();
        const pptx = lower.endsWith('.pptx');
        const where = r.page === null ? '' : pptx ? ` 슬라이드 ${r.page}` : ` p.${r.page}`;
        const href = pptx
          ? fileUrl(review.projectId, `materials/${file}.md`)
          : `${fileUrl(review.projectId, `materials/${file}`)}${lower.endsWith('.pdf') && r.page !== null ? `#page=${r.page}` : ''}`;
        return (
          <a key={i} className="chip" href={appUrl(href)} target="_blank" rel="noreferrer" title={`${file}${where} 열기`}>
            {file}
            {where}
          </a>
        );
      })}
    </div>
  );
}
