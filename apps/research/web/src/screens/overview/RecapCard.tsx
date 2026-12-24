import type { RecapView } from '@api/harness.ts';
import { useEffect, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago } from '../../lib/format.ts';
import { awayText, moveText, recapCounts, recapGroups } from '../../lib/recap.ts';
import { AppLink } from '../../ui/bits.tsx';
import { Sparkle } from '../../ui/icons.tsx';
import { CheckBadge } from '../../ui/team.tsx';
import { toast } from '../../ui/toast.tsx';

/** 「지난번 이후」(현황 위): 마지막으로 본 뒤에 바뀐 주장, 끝난 작업, 정한 것, 새로 알게 된 것. 바뀐 것이 없으면 카드가 없다. */
export function RecapCard({ projectId }: { readonly projectId: number }) {
  const [r, setR] = useState<RecapView | null>(null);
  useEffect(() => {
    let live = true;
    setR(null);
    // 읽지 못해도 현황은 그대로 쓴다. 다음에 열 때 다시 본다
    void api.harness.visit(projectId).then(
      (v) => (live ? setR(v.recap) : undefined),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [projectId]);
  if (r === null) {
    return null;
  }
  const done = async () => {
    try {
      await api.harness.visitDone(projectId);
      setR(null);
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };
  const groups = recapGroups(r);
  return (
    <section className="card rc" aria-labelledby="ov-recap-h">
      <h2 className="card-h" id="ov-recap-h">
        <span className="ic">
          <Sparkle size={14} />
        </span>
        지난번 이후
        <span className="sub">
          {awayText(r)}, 마지막 확인 {ago(r.since)}
        </span>
        <span className="sp" />
        <button type="button" className="btn sm" onClick={() => void done()}>
          확인했습니다
        </button>
      </h2>
      {r.claims.length === 0 ? null : (
        <ul className="rc-claims">
          {r.claims.map((c) => (
            <li key={c.id}>
              <b>{c.id}</b> {c.title}
              <span className="rc-move">{moveText(c)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="rc-n">{recapCounts(r).join(', ')}</p>
      {groups.length === 0 ? null : (
        <details className="fold" open={r.tasks.length <= 5}>
          <summary>끝난 작업 {r.tasks.length}건</summary>
          <div className="fold-body rc-groups">
            {groups.map((g) => (
              <div key={g.claim ?? ''}>
                {groups.length > 1 ? <h3>{g.claim ?? '그 밖'}</h3> : null}
                <ul>
                  {g.tasks.map((t) => (
                    <li key={t.id}>
                      <AppLink href={`/?task=${t.id}`} className="tm-task-t">
                        {t.title}
                      </AppLink>
                      <CheckBadge label={t.label} tone={t.tone} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      )}
      <Lines title="결정" items={r.decisions.map((d) => `${d.title}: ${d.result}`)} />
      <Lines title="새로 알게 된 것" items={r.findings} />
    </section>
  );
}

function Lines({ title, items }: { readonly title: string; readonly items: readonly string[] }) {
  return items.length === 0 ? null : (
    <div className="lp-next">
      <b>{title}</b>
      <ul>
        {items.map((x, i) => (
          <li key={i}>{x}</li>
        ))}
      </ul>
    </div>
  );
}
