import { type FormEvent, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { inParens } from '../../lib/format.ts';
import { app } from '../../lib/store.ts';
import { Plus } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';

/**
 * 주소로 문헌 추가: arXiv 번호나 주소, DOI 를 적으면 서버가 서지 정보를 찾아 PDF 를 받아 분석까지 한다
 * (PDF 가 없거나 받지 못하면 링크만 넣고 이유를 알린다).
 */
export function AddByAddress({ projectId, onAdded }: { readonly projectId: number; readonly onAdded: () => void }) {
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (address.trim() === '' || busy) {
      return;
    }
    setBusy(true);
    try {
      const r = await api.references.byAddress(projectId, address.trim());
      const title = r.reference.title;
      if (r.linkOnly) {
        toast(`「${title}」는 링크만 넣었습니다${inParens(r.reason ?? '이유를 알 수 없습니다.')}. 원문 PDF 를 올리면 분석합니다.`, 'warn');
      } else if (r.analyzeError !== null) {
        toast(`「${title}」 PDF 는 넣었지만 분석을 접수하지 못했습니다${inParens(r.analyzeError)}. 「다시 분석」을 누르세요.`, 'warn');
      } else {
        toast(`「${title}」 PDF 를 받아 서재에 넣었습니다. Claude 가 분석합니다.`, 'ok');
        void app.loadActive();
      }
      setAddress('');
      onAdded();
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="addr-add" onSubmit={(ev) => void submit(ev)}>
      <label className="sr-only" htmlFor={`addr-${projectId}`}>
        arXiv 번호나 DOI
      </label>
      <input
        id={`addr-${projectId}`}
        className="in sm"
        value={address}
        onChange={(ev) => setAddress(ev.target.value)}
        placeholder="arXiv 번호나 DOI"
        title="예: 1706.03762, arxiv.org/abs/…, 10.1038/nature14539, doi.org/…"
        disabled={busy}
      />
      <button type="submit" className="btn sm" disabled={busy || address.trim() === ''} title="서지 정보를 찾아 PDF 를 받아 넣습니다">
        {busy ? <span className="spin" aria-hidden="true" /> : <Plus size={13} />} 주소로 추가
      </button>
    </form>
  );
}
