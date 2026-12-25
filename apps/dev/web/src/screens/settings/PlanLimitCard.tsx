import type { AutoLimits, AutoLimitsView } from '@api/plan.ts';
import { AutoLimitFields } from '@forgestead/ui/AutoLimitFields.tsx';
import { useEffect, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { useOnShow } from '../../lib/changes.ts';
import { ListTree } from '../../ui/icons.tsx';
import { toast } from '../../ui/toast.tsx';

/** 계획이 다음 이슈를 스스로 시작하는 시간대와 하루 한도. 모든 계획에 함께 적용한다. */
export function PlanLimitCard({ reload }: { readonly reload: number }) {
  const [view, setView] = useState<AutoLimitsView | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    try {
      setView(await api.plans.limits());
    } catch {
      // 다시 보일 때 다시 읽는다
    }
  };
  useEffect(() => {
    void load();
  }, [reload]);
  useOnShow(load);
  const save = async (limits: AutoLimits) => {
    setBusy(true);
    try {
      const r = await api.plans.saveLimits(limits);
      toast(r.result, r.ok ? 'ok' : 'err');
    } catch (e) {
      toast(errorText(e), 'err');
    }
    await load();
    setBusy(false);
  };
  if (view === null) {
    return null;
  }
  return (
    <section className="card" id="planLimitCard">
      <h2>
        <span className="ic">
          <ListTree />
        </span>
        계획 자동 진행
        <span className="sp" />
      </h2>
      <div className="hint">
        계획이 다음 이슈를 스스로 시작하는 시간대와 하루에 시작할 이슈 수입니다. 직접 승인하거나 다시 시작한 이슈와 진행 중인 이슈는 막지
        않습니다. 직접 시작한 계획의 이슈도 오늘 시작한 수에 포함됩니다.
      </div>
      <AutoLimitFields view={view} dailyLabel="하루에 시작할 이슈" unit="개" busy={busy} onChange={(limits) => void save(limits)} />
    </section>
  );
}
