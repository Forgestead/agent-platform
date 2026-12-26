import type { RecapView } from '@api/harness.ts';

import { type ClaimNames, claimText } from '../../lib/claim-names.ts';
import { moveText, recapCounts, recapGroups } from '../../lib/recap.ts';
import { AppLink } from '../../ui/bits.tsx';
import { ClaimTag } from '../../ui/claims.tsx';
import { CheckBadge } from '../../ui/team.tsx';

/** 마지막으로 본 뒤에 바뀐 주장, 끝난 작업, 정한 것, 새로 알게 된 것. */
export function RecapBody({ r, names }: { readonly r: RecapView; readonly names: ClaimNames }) {
  const groups = recapGroups(r);
  return (
    <div className="rc">
      {r.claims.length === 0 ? null : (
        <ul className="rc-claims">
          {r.claims.map((c) => (
            <li key={c.id}>
              <ClaimTag names={names} id={c.id} /> {names.has(c.id) ? null : c.title}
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
                {groups.length > 1 ? <h3>{g.claim === null ? '그 밖' : claimText(names, g.claim)}</h3> : null}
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
    </div>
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
