import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { app, useActiveOf } from '../../lib/store.ts';
import { Refresh } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';

/** 방향 점검을 시작하는 단추. 첫 화면과 연구 지도가 함께 쓴다. */
export function CheckButton({
  projectId,
  again,
  missing,
}: {
  readonly projectId: number;
  readonly again: boolean;
  readonly missing: boolean;
}) {
  const running = useActiveOf(projectId, ['CLAIM_CHECK'])[0];
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      await api.submit.claimCheck(projectId);
      void app.loadActive();
      toast('방향 점검을 요청했습니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  const on = busy || running !== undefined;
  const label =
    running === undefined ? (again ? '방향 다시 점검' : '방향 점검') : running.status === 'RUNNING' ? '방향 점검 중' : '방향 점검 대기 중';
  return (
    <button type="button" className="btn sm" disabled={on || missing} onClick={() => void start()}>
      {on ? <span className="spin" aria-hidden="true" /> : <Refresh size={13} />}
      {label}
    </button>
  );
}
