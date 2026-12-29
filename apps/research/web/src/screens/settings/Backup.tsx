import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago, fileSize } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { toast } from '../../ui/toast.tsx';

/** 공통 설정의 「기록 백업」: 마지막 백업과 「지금 백업」. 이 PC 의 모든 연구가 한 파일에 있어 연구마다 따로 뜨지 않는다. */
export function Backup() {
  const res = useResource('backup', (signal) => api.backup.view(signal), { projectId: null });
  const [busy, setBusy] = useState(false);
  const d = res.data;
  const last = d?.files[0];
  const run = async () => {
    setBusy(true);
    try {
      const next = await api.backup.run();
      res.mutate(() => next);
      if (next.error === null) {
        toast('기록을 백업했습니다.', 'ok');
      }
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card st-card">
      <h2>기록 백업</h2>
      <div className="row wraps">
        <span>
          {d === null
            ? (res.error ?? '불러오는 중…')
            : last === undefined
              ? '아직 백업이 없습니다.'
              : `마지막 백업 ${ago(last.at)}(${fileSize(last.bytes)}), 보관 중 ${d.files.length}개`}
        </span>
        <button type="button" className="btn sm" disabled={busy || d === null} onClick={() => void run()}>
          {busy ? <span className="spin" aria-hidden="true" /> : null}
          지금 백업
        </button>
      </div>
      {d === null ? null : (
        <div className="hint">
          모든 연구의 결정, 작업, 검증 기록을 하루에 한 번 <code>{d.folder}</code>에 백업합니다. 연구 폴더의 파일은 포함하지 않습니다. PC가
          고장 나도 남도록 <code>.env</code>의 <code>RESEARCH_AGENT_BACKUP_DIR</code>에 다른 디스크의 폴더를 지정하는 것이 좋습니다.
        </div>
      )}
      {d === null || d.error === null ? null : <div className="form-err">백업하지 못했습니다: {d.error}</div>}
    </section>
  );
}
