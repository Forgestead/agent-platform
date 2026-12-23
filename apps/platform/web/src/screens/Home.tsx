import type { OverviewView } from '@api/overview.ts';
import type { Usage } from '@forgestead/contract/status.ts';

import { api } from '../lib/api.ts';
import { ago, claudeBadge, jobsOf, levelOf, noticesOf, troublesOf, turnsOf, until, usageOf, WINDOW_LABEL } from '../lib/overview.ts';
import { usePolled } from '../lib/use-polled.ts';
import { Empty, Head, Icon, PlatformIcon, PlatformName, Who } from '../ui/bits.tsx';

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
        title={turns.length > 0 ? `확인할 일 ${turns.length}건` : '확인할 일이 없습니다'}
        sub={turns.length > 0 ? '승인하거나 답변하면 Claude가 다음 단계를 진행합니다.' : '승인이나 답변이 필요한 작업이 여기에 표시됩니다.'}
      />
      {troublesOf(view).map((t) => (
        <div key={t.platform.id} className={`callout ${t.level}`}>
          <Who p={t.platform} />
          <span>{t.text}</span>
          <a className="btn" href="/platforms">
            확인
          </a>
        </div>
      ))}
      <div className="cols">
        <section className="card list" aria-label="확인할 일">
          {turns.length === 0 ? (
            <Empty title={installed ? '모두 확인했습니다' : '설치된 플랫폼이 없습니다'}>
              {installed ? (
                '왼쪽 메뉴에서 플랫폼을 선택해 새 작업을 시작하세요.'
              ) : (
                <>
                  <p>필요한 플랫폼만 설치하세요. 설치하면 왼쪽 메뉴에 나타납니다.</p>
                  <a className="btn primary" href="/platforms">
                    플랫폼 선택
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
              실행 중 <span className="c">{jobs.length}</span>
            </h2>
            {jobs.length === 0 ? (
              <Empty>실행 중인 작업이 없습니다.</Empty>
            ) : (
              <ul className="rows">
                {jobs.map((j) => (
                  <li key={`${j.platform.id} ${j.id}`}>
                    <a className="r" href={j.href}>
                      <Who p={j.platform} />
                      <span className="b">
                        <span className="t">{j.title}</span>
                        <span className="m">
                          {[j.place, j.state === 'queued' ? '대기 중' : `${ago(j.at, now)} 시작`].filter(Boolean).join(', ')}
                        </span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <ClaudeCard view={view} usage={usage} now={now} />
          <section className="card">
            <h2>
              최근 알림
              {notices.length > RECENT ? <a href="/notices">전체 보기</a> : null}
            </h2>
            {notices.length === 0 ? <Empty>아직 알림이 없습니다.</Empty> : <NoticeRows notices={notices.slice(0, RECENT)} now={now} />}
          </section>
        </div>
      </div>
    </>
  );
}

/** 값이 이보다 오래되었으면 언제 것인지 알린다 */
const OLD_MS = 15 * 60_000;
const CLAUDE_EVERY_MS = 60_000;

/** Claude Code 의 연결과 구독 한도. 플랫폼들이 하나를 함께 쓴다. */
function ClaudeCard({ view, usage, now }: { readonly view: OverviewView; readonly usage: Usage | null; readonly now: number }) {
  const claude = usePolled(api.claude.view, CLAUDE_EVERY_MS).value;
  const badge = claude === null ? null : claudeBadge(claude.state, view);
  return (
    <section className="card">
      <h2>
        Claude Code
        {badge === null ? null : <span className={`badge ${badge.tone}`}>{badge.label}</span>}
        <a href="/settings">설정</a>
      </h2>
      {usage === null ? (
        <Empty>사용량은 플랫폼을 실행하면 표시됩니다.</Empty>
      ) : (
        usage.windows.map((w) => {
          const used = Math.round(w.percent);
          return (
            <div key={w.id} className={`meter ${levelOf(used)}`}>
              <span>{WINDOW_LABEL[w.id]} 사용량</span>
              <b>{used}%</b>
              <span className="m">{w.resetsAt === null ? '' : `${until(w.resetsAt, now)} 초기화`}</span>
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
        })
      )}
      {usage !== null && now - Date.parse(usage.at) > OLD_MS ? <p className="m when">{ago(usage.at, now)} 확인한 값</p> : null}
    </section>
  );
}

export function NoticeRows({ notices, now }: { readonly notices: ReturnType<typeof noticesOf>; readonly now: number }) {
  return (
    <ul className="rows">
      {notices.map((n) => (
        <li key={`${n.platform.id} ${n.id}`}>
          <a className="r" href={n.href}>
            <span className={`nic ${n.level}`}>
              <PlatformIcon p={n.platform} />
            </span>
            <span className="b">
              <span className="t">{n.title}</span>
              <span className="m">
                <PlatformName p={n.platform} />, {ago(n.at, now)}
              </span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
