import type { WebDocView } from '@api/settings.ts';
import { useEffect, useRef, useState } from 'react';

import { api } from '../../lib/api.ts';
import { toast } from '../../ui/toast.tsx';

/** 웹 문서 한 건의 상태. 받지 못했어도 이전 내용이 있으면 그것을 쓴다고 알린다. */
export function webDocState(d: WebDocView): { readonly bad: boolean; readonly text: string } {
  const at = d.fetchedAt === null ? null : new Date(d.fetchedAt).toLocaleDateString('ko-KR');
  if (d.error !== null) {
    return { bad: true, text: at === null ? d.error : `${d.error} ${at}에 받은 내용을 사용합니다.` };
  }
  return { bad: false, text: at === null ? '아직 받지 않았습니다' : `${d.chars.toLocaleString()}자 · ${at}에 받음` };
}

/** 저장된 참고 문서 가운데 웹 주소의 상태. 받은 적 없는 주소가 있으면 바로 받아 결과를 보여 준다. */
export function WebDocs({ path, addresses }: { readonly path: string; readonly addresses: readonly string[] }) {
  const [pages, setPages] = useState<readonly WebDocView[]>([]);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const key = addresses.join('\n');

  const load = async (refresh: boolean) => {
    const my = ++seq.current;
    setBusy(true);
    try {
      let list = await (refresh ? api.projectSettings.refreshWebDocs(path) : api.projectSettings.webDocs(path));
      if (!refresh && list.pages.some((p) => p.fetchedAt === null && p.error === null)) {
        if (my === seq.current) {
          setPages(list.pages);
        }
        list = await api.projectSettings.refreshWebDocs(path);
      }
      if (my === seq.current) {
        setPages(list.pages);
      }
    } catch {
      if (my === seq.current) {
        toast('웹 문서를 불러오지 못했습니다', 'err');
      }
    }
    if (my === seq.current) {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (key === '') {
      seq.current++;
      setPages([]);
      setBusy(false);
    } else {
      void load(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 저장된 주소가 바뀔 때만 다시 읽는다
  }, [path, key]);

  if (key === '') {
    return null;
  }
  return (
    <div className="psFound" id="psWebDocs">
      {pages.map((p) => {
        const s = webDocState(p);
        return (
          <div className="psFoundRow" key={p.url}>
            <a href={p.url} target="_blank" rel="noopener noreferrer" style={{ overflowWrap: 'anywhere' }}>
              {p.title ?? p.url}
            </a>
            <span className={s.bad ? 'pserr' : undefined}>{busy && p.fetchedAt === null ? '불러오는 중' : s.text}</span>
          </div>
        );
      })}
      <div>
        <button type="button" className="btn sm" id="psWebRefresh" disabled={busy} onClick={() => void load(true)}>
          {busy ? '불러오는 중' : '웹 문서 새로고침'}
        </button>
      </div>
    </div>
  );
}
