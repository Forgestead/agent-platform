import type { CandidateView } from '@api/views.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useFlash } from '../../lib/flash.ts';
import { authorsText, inParens, urlHost } from '../../lib/format.ts';
import { app } from '../../lib/store.ts';
import { AppLink, LongText, Relevance } from '../../ui/bits.tsx';
import { Check, External, Plus, X } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';

/**
 * 후보 카드: 제목(원문 링크)·연도·출처·저자·추천 이유·요약(접기)·관련도, 「추가」·「무시」.
 * 「추가」는 PDF 를 받아 오느라 1분까지 걸릴 수 있어 그동안 카드에 진행을 보인다. 받지 못하면 링크만 넣고 이유를 알린다.
 */
export function CandidateCard({ c, onChanged }: { readonly c: CandidateView; readonly onChanged: () => void }) {
  const [busy, setBusy] = useState<'accept' | 'dismiss' | null>(null);
  const [linkOnly, setLinkOnly] = useState<string | null>(null);
  const flashOn = useFlash([`candidate:${c.id}`]);

  const accept = async () => {
    setBusy('accept');
    try {
      const r = await api.candidates.accept(c.id);
      if (r.linkOnly) {
        const why = r.reason ?? '이유를 알 수 없습니다.';
        setLinkOnly(why);
        toast(`「${c.title}」는 링크만 넣었습니다${inParens(why)}. 원문에서 PDF 를 내려받아 서재에 올리면 분석합니다.`, 'warn');
      } else if (r.analyzeError !== null) {
        toast(
          `「${c.title}」 PDF 는 서재에 넣었지만 분석을 접수하지 못했습니다${inParens(r.analyzeError)}. 서재에서 「다시 분석」을 누르세요.`,
          'warn',
        );
      } else {
        toast(`「${c.title}」 PDF 를 받아 서재에 넣었습니다. Claude 가 분석합니다.`, 'ok');
        void app.loadActive();
      }
      onChanged();
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(null);
    }
  };

  const dismiss = async () => {
    setBusy('dismiss');
    try {
      await api.candidates.dismiss(c.id);
      onChanged();
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(null);
    }
  };

  const meta = [c.year === null ? null : String(c.year), c.venue, authorsText(c.authors, 3) || null].filter(
    (x): x is string => x !== null && x !== '',
  );
  return (
    <article className={`cand${flashOn ? ' flash' : ''}${busy === 'accept' ? ' busy' : ''}`} aria-labelledby={`cand-${c.id}`}>
      <div className="cand-top">
        <a id={`cand-${c.id}`} className="cand-title" href={c.url} target="_blank" rel="noopener noreferrer" title="원문 열기(새 탭)">
          {c.title} <External size={12} />
        </a>
      </div>
      <div className="cand-meta">{meta.join(' · ')}</div>
      <div className="cand-row">
        <Relevance value={c.relevance} />
        {c.pdfUrl === null ? (
          <span className="chip sm">PDF 주소 없음 · 링크만</span>
        ) : (
          // 「추가」를 누르면 서버가 이 호스트에서 PDF 를 받아 온다(샌드박스 밖). 누르기 전에 어디서 받는지 보인다
          <span className="chip sm ok" title={`「추가」 때 받아 올 주소: ${c.pdfUrl}`}>
            PDF 있음 · {urlHost(c.pdfUrl) ?? '주소 꼴 아님'}
          </span>
        )}
      </div>
      <div className="cand-reason">
        <span className="cand-l">추천 이유</span>
        <span>{c.reason}</span>
      </div>
      {c.summary.trim() === '' ? null : (
        <div className="cand-sum">
          <span className="cand-l">요약</span>
          <LongText text={c.summary} lines={3} />
        </div>
      )}
      {linkOnly === null ? null : <div className="callout warn cand-note">링크만 넣었습니다: {linkOnly}</div>}
      <div className="cand-actions">
        {c.state === 'PENDING' ? (
          <>
            <button
              type="button"
              className="btn sm primary"
              onClick={() => void accept()}
              disabled={busy !== null}
              aria-label={`${c.title} 서재에 추가`}
            >
              {busy === 'accept' ? <span className="spin" aria-hidden="true" /> : <Plus size={13} />}
              {busy === 'accept' ? (c.pdfUrl === null ? '넣는 중…' : 'PDF 받는 중…(최대 1분)') : '추가'}
            </button>
            <button
              type="button"
              className="btn sm ghost"
              onClick={() => void dismiss()}
              disabled={busy !== null}
              aria-label={`${c.title} 무시`}
            >
              {busy === 'dismiss' ? <span className="spin" aria-hidden="true" /> : <X size={13} />} 무시
            </button>
          </>
        ) : c.state === 'ADDING' ? (
          <span className="chip sm run">
            <span className="spin" aria-hidden="true" /> 추가하는 중…
          </span>
        ) : c.state === 'ADDED' ? (
          <>
            <span className="chip sm ok">
              <Check size={11} /> 서재에 추가함
            </span>
            {c.referenceId === null ? null : (
              <AppLink href={`/literature?tab=library&ref=${c.referenceId}`} className="btn xs">
                서재에서 보기
              </AppLink>
            )}
          </>
        ) : (
          <span className="chip sm">무시함</span>
        )}
      </div>
    </article>
  );
}
