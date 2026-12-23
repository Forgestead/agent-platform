import type { OverviewView } from '@api/overview.ts';
import type { Usage } from '@forgestead/contract/status.ts';

import { ago, jobsOf, noticesOf, troublesOf, turnsOf, until, usageOf } from '../lib/overview.ts';
import { Empty, Head, Icon, Who } from '../ui/bits.tsx';

const RECENT = 5;

/** 홈: 플랫폼을 가리지 않고 사람이 해야 다음으로 가는 것을 오래된 것부터 보인다. */
export function Home({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  const turns = turnsOf(view);
  const jobs = jobsOf(view);
  const notices = noticesOf(view);
  const usage = usageOf(view, now);
  const installed = view.platforms.some((p) => p.state !== 'missing');
  return (
    <>
      <Head
        title={turns.length > 0 ? `내 차례 ${turns.length}건` : '내 차례가 없습니다'}
        sub={turns.length > 0 ? '승인하거나 답하면 Claude 가 다음 단계로 넘어갑니다.' : '확인할 것이 생기면 여기에 모입니다.'}
      />
      {troublesOf(view).map((t) => (
        <div key={t.platform.id} className={`callout ${t.level}`}>
          <Who p={t.platform} />
          <span>{t.text}</span>
          <a className="btn" href="/platforms">
            확인하기
          </a>
        </div>
      ))}
      <div className="cols">
        <section className="card list" aria-label="내 차례">
          {turns.length === 0 ? (
            <Empty title={installed ? '모두 확인했습니다' : '설치된 플랫폼이 없습니다'}>
              {installed ? (
                '왼쪽 메뉴에서 플랫폼을 골라 새 일을 시작하세요.'
              ) : (
                <>
                  <p>쓸 것만 골라 설치하세요. 설치하면 왼쪽 메뉴에 나타납니다.</p>
                  <a className="btn primary" href="/platforms">
                    플랫폼 고르기
                  </a>
                </>
              )}
            </Empty>
          ) : (
            <ul className="rows">
              {turns.map((t) => (
                <li key={`${t.platform.id} ${t.id}`}>
                  <a className="r" href={t.href}>
                    <Who p={t.platform} />
                    <span className="b">
                      <span className="t">{t.title}</span>
                      <span className="m">{[t.place, ago(t.at, now)].filter(Boolean).join(', ')}</span>
                    </span>
                    <span className="badge warn">{t.ask}</span>
                    <span className="go">
                      <Icon d="M9 6l6 6-6 6" size={16} />
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className="side">
          <section className="card">
            <h2>
              작업 <span className="c">{jobs.length}</span>
            </h2>
            {jobs.length === 0 ? (
              <Empty>도는 작업이 없습니다.</Empty>
            ) : (
              <ul className="rows">
                {jobs.map((j) => (
                  <li key={`${j.platform.id} ${j.id}`}>
                    <a className="r" href={j.href}>
                      <Who p={j.platform} />
                      <span className="b">
                        <span className="t">{j.title}</span>
                        <span className="m">
                          {[j.place, j.state === 'queued' ? '차례를 기다림' : `${ago(j.at, now)} 시작`].filter(Boolean).join(', ')}
                        </span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {usage === null ? null : <UsageCard usage={usage} now={now} />}
          <section className="card">
            <h2>
              최근 알림
              {notices.length > RECENT ? <a href="/notices">모두 보기</a> : null}
            </h2>
            {notices.length === 0 ? <Empty>아직 알림이 없습니다.</Empty> : <NoticeRows notices={notices.slice(0, RECENT)} now={now} />}
          </section>
        </div>
      </div>
    </>
  );
}

const WINDOW_LABEL = { '5h': '5시간', '7d': '7일' } as const;
/** 값이 이보다 오래되었으면 언제 것인지 알린다 */
const OLD_MS = 15 * 60_000;

/** Claude 구독 한도. 세 플랫폼이 계정 하나를 나눠 쓴다. */
function UsageCard({ usage, now }: { readonly usage: Usage; readonly now: number }) {
  return (
    <section className="card">
      <h2>
        Claude 사용량
        {now - Date.parse(usage.at) > OLD_MS ? <span className="when">{ago(usage.at, now)} 값</span> : null}
      </h2>
      {usage.windows.map((w) => {
        const used = Math.round(w.percent);
        return (
          <div key={w.id} className={`meter ${used >= 90 ? 'err' : used >= 70 ? 'warn' : ''}`}>
            <span>{WINDOW_LABEL[w.id]}</span>
            <b>{used}%</b>
            <span className="m">{w.resetsAt === null ? '' : `${until(w.resetsAt, now)} 다시 참`}</span>
            <span
              className="bar"
              role="meter"
              aria-label={`${WINDOW_LABEL[w.id]} 사용량`}
              aria-valuenow={used}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <i style={{ width: `${used}%` }} />
            </span>
          </div>
        );
      })}
    </section>
  );
}

export function NoticeRows({ notices, now }: { readonly notices: ReturnType<typeof noticesOf>; readonly now: number }) {
  return (
    <ul className="rows">
      {notices.map((n) => (
        <li key={`${n.platform.id} ${n.id}`}>
          <a className="r" href={n.href}>
            <span className={`pt ${n.level}`} />
            <span className="b">
              <span className="t">{n.title}</span>
              <span className="m">
                {n.platform.label}, {ago(n.at, now)}
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
