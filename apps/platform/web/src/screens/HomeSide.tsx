import type { OverviewView } from '@api/overview.ts';

import { api } from '../lib/api.ts';
import { ago, weekOf } from '../lib/overview.ts';
import { usePolled } from '../lib/use-polled.ts';
import { tint } from '../ui/bits.tsx';

const MOBILE_EVERY_MS = 30_000;
const WEEKDAY = new Intl.DateTimeFormat('ko-KR', { weekday: 'short' });
const DATE = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric' });

/** 최근 7일에 끝난 작업을 날마다, 플랫폼의 색으로 쌓아 보인다. 수는 범례와 막대의 설명에 있다. */
export function WeekCard({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  const week = weekOf(view, now);
  const top = Math.max(1, ...week.days.map((d) => d.total));
  return (
    <section className="card">
      <h2>
        최근 7일 <span className="c">{`${week.total}건${week.more ? ' 이상' : ''}`}</span>
        {week.failed === 0 ? null : <span className="badge err">실패 {week.failed}</span>}
      </h2>
      {week.total === 0 ? (
        <p className="m">끝난 작업이 하루 단위로 표시됩니다.</p>
      ) : (
        <>
          <ul className="week" aria-label="날짜별로 끝난 작업">
            {week.days.map((d, i) => {
              const each = week.platforms.map(({ platform }, k) => ({ platform, count: d.counts[k]! })).filter((x) => x.count > 0);
              const text = `${DATE.format(d.at)}: ${each.map((x) => `${x.platform.label} ${x.count}건`).join(', ') || '없음'}`;
              return (
                <li key={d.at} tabIndex={0} aria-label={text}>
                  <span className="col" aria-hidden="true">
                    {each.map((x) => (
                      <i key={x.platform.id} className="tint" style={{ ...tint(x.platform), height: `${(x.count / top) * 100}%` }} />
                    ))}
                  </span>
                  <span className="day" aria-hidden="true">
                    {i === week.days.length - 1 ? '오늘' : WEEKDAY.format(d.at)}
                  </span>
                  <span className="tip" aria-hidden="true">
                    {text}
                  </span>
                </li>
              );
            })}
          </ul>
          <ul className="key">
            {week.platforms.map(({ platform, total }) => (
              <li key={platform.id}>
                <i className="tint" style={tint(platform)} />
                {platform.label} <b>{total}</b>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** 등록한 모바일. 없으면 무엇을 할 수 있는지 알리고 연결 화면으로 잇는다. */
export function MobileCard({ now }: { readonly now: number }) {
  const status = usePolled(api.mobile.status, MOBILE_EVERY_MS).value;
  if (status === null) {
    return null;
  }
  const waiting = status.devices.some((d) => d.status === 'pending');
  const devices = status.devices.filter((d) => d.status === 'active');
  return (
    <section className="card">
      <h2>
        모바일
        {waiting ? <span className="badge warn">승인 대기</span> : null}
        <a href="/mobile">{devices.length === 0 ? '연결하기' : '관리'}</a>
      </h2>
      {devices.length === 0 ? (
        <p className="m">모바일을 연결하면 밖에서도 알림을 받고 작업을 승인할 수 있습니다.</p>
      ) : (
        <ul className="rows">
          {devices.map((d) => (
            <li key={d.id} className="r">
              <span className="b">
                <span className="t">{d.name}</span>
                <span className="m">
                  {d.lastSeenAt === null ? '접속 기록 없음' : `${ago(new Date(d.lastSeenAt).toISOString(), now)} 접속`}
                </span>
              </span>
              <span className={`badge ${d.push ? 'ok' : ''}`}>{d.push ? '알림 켜짐' : '알림 꺼짐'}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
