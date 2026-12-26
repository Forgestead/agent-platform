import { JOURNAL_KIND_LABELS, JOURNAL_KINDS, type JournalEntry, type JournalKind } from '@api/study.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { type ClaimNames, claimsText } from '../../lib/claim-names.ts';
import { clock, shortDate } from '../../lib/format.ts';
import { moveText } from '../../lib/recap.ts';
import { useResource } from '../../lib/resource.ts';
import { setQuery } from '../../lib/router.ts';
import { AppLink, Empty, LongText, Skeleton } from '../../ui/bits.tsx';
import { ClaimTag } from '../../ui/claims.tsx';
import { Download } from '../../ui/icons.tsx';
import { FindingsCard } from '../overview/Findings.tsx';
import { TimelineCard } from '../overview/Timeline.tsx';
import { useClaimNames } from '../overview/use-claims.ts';
import { useOverview } from '../overview/use-overview.ts';
import { entryHref, type JournalDay, journalDays, kindCount, monthLabel, monthNumbers, splitFindings } from './study.ts';

/** 연구 일지: 달마다의 요약과, 주장의 변화, 결정, 작업, 실험, 점검, 발견을 날짜순으로. 아래에는 핵심 발견과 최근 작업을 둔다. 기록에서 만들며 Claude 를 부르지 않는다. */
export function Journal({ projectId, month }: { readonly projectId: number; readonly month: string | null }) {
  const [kind, setKind] = useState<JournalKind | null>(null);
  const res = useResource(`h-journal:${projectId}:${month ?? ''}`, (signal) => api.harness.journal(projectId, month, signal), {
    projectId,
    kinds: ['h-task', 'h-run', 'h-decision', 'h-paper', 'h-submission', 'experiment', 'finding', 'reference'],
    delay: 400,
  });
  const names = useClaimNames(projectId);
  const ov = useOverview(projectId).data;
  const d = res.data;
  if (d === null) {
    return res.error === null ? <Skeleton lines={6} /> : <div className="form-err">{res.error}</div>;
  }
  const s = d.summary;
  const months = d.months.includes(s.month) ? d.months : [s.month, ...d.months];
  const days = journalDays(d.entries, kind);
  return (
    <>
      <section className="card" aria-labelledby="sd-month-h">
        <h1 className="card-h sd-month" id="sd-month-h">
          {monthLabel(s.month)} 요약
          <span className="sp" />
          <select className="in sm" aria-label="월 선택" value={s.month} onChange={(e) => setQuery({ month: e.target.value })}>
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
              </option>
            ))}
          </select>
          <a className="btn sm" href={appUrl(api.harness.journalUrl(projectId, s.month))} download>
            <Download size={13} /> Markdown
          </a>
        </h1>
        <dl className="sd-nums">
          {monthNumbers(s).map((n) => (
            <div key={n.label}>
              <dt>{n.label}</dt>
              <dd>
                {n.value}
                {n.note === '' ? null : <span className="hint">{n.note}</span>}
              </dd>
            </div>
          ))}
        </dl>
        {s.claims.length === 0 ? (
          <p className="tm-note">이 달에 상태가 바뀐 주장은 없습니다.</p>
        ) : (
          <ul className="rc-claims">
            {s.claims.map((c) => (
              <li key={c.id}>
                <ClaimTag names={names} id={c.id} /> {names.has(c.id) ? null : c.title}
                <span className="rc-move">{moveText(c)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card" aria-label="날짜별 기록">
        <div className="chips" role="group" aria-label="종류로 필터">
          {[null, ...JOURNAL_KINDS].map((k) => {
            const n = k === null ? d.entries.length : kindCount(d.entries, k);
            return (
              <button
                key={k ?? 'all'}
                type="button"
                className={`chip${kind === k ? ' accent' : ''}`}
                aria-pressed={kind === k}
                disabled={n === 0 && kind !== k}
                onClick={() => setKind(k)}
              >
                {k === null ? '전체' : JOURNAL_KIND_LABELS[k]} {n}
              </button>
            );
          })}
        </div>
        {days.length === 0 ? (
          <Empty small title="이 달의 기록이 없습니다" />
        ) : (
          days.map((day) => <Day key={day.key} day={day} fold={kind === null} names={names} />)
        )}
      </section>
      {ov === null ? null : (
        <>
          <FindingsCard projectId={projectId} findings={ov.findings} total={ov.counts.findings} />
          <TimelineCard timeline={ov.timeline} />
        </>
      )}
    </>
  );
}

/** 하루의 기록. 전체를 볼 때는 많은 발견을 접는다. */
function Day({ day, fold, names }: { readonly day: JournalDay; readonly fold: boolean; readonly names: ClaimNames }) {
  const { rest, folded } = fold ? splitFindings(day.entries) : { rest: day.entries, folded: [] };
  return (
    <div className="sd-day">
      <h2>{shortDate(day.at)}</h2>
      <Entries list={rest} names={names} />
      {folded.length === 0 ? null : (
        <details className="fold sd-finds">
          <summary>발견 {folded.length}건</summary>
          <Entries list={folded} names={names} />
        </details>
      )}
    </div>
  );
}

function Entries({ list, names }: { readonly list: readonly JournalEntry[]; readonly names: ClaimNames }) {
  return list.length === 0 ? null : (
    <ul>
      {list.map((e, i) => (
        <Entry key={`${e.kind}${e.at}${i}`} e={e} names={names} />
      ))}
    </ul>
  );
}

function Entry({ e, names }: { readonly e: JournalEntry; readonly names: ClaimNames }) {
  const href = entryHref(e);
  const d = e.decision;
  return (
    <li className={`sd-entry t-${e.tone}`}>
      <span className="hint">{clock(e.at)}</span>
      <span className="chip sm">{JOURNAL_KIND_LABELS[e.kind]}</span>
      <div>
        <div className={d !== null && d.replacedBy !== null ? 'sd-old' : undefined}>
          {e.kind === 'finding' ? (
            <>
              <LongText text={e.title} lines={2} />
              {href === null ? null : (
                <AppLink href={href} className="hint">
                  출처 보기
                </AppLink>
              )}
            </>
          ) : href === null ? (
            <b>{e.title}</b>
          ) : (
            <AppLink href={href}>{e.title}</AppLink>
          )}
          {e.claims.length === 0 || e.kind === 'claim' ? null : <span className="hint"> {claimsText(names, e.claims)}</span>}
        </div>
        {e.detail === '' ? null : <LongText text={e.detail} lines={2} className="sd-detail" />}
        {d === null ? null : (
          <details className="fold">
            <summary>
              {d.sourceLabel}
              {d.replacedBy === null ? ', 이유 보기' : `, 뒤의 결정(${d.replacedBy}번)으로 바뀌었습니다`}
            </summary>
            <div className="fold-body">
              <p className="pre-wrap">{d.reason}</p>
              {d.alternatives.length === 0 ? null : (
                <>
                  <b>선택하지 않은 방법</b>
                  <ul>
                    {d.alternatives.map((a) => (
                      <li key={a.text}>
                        {a.text}: {a.why}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </details>
        )}
      </div>
    </li>
  );
}
