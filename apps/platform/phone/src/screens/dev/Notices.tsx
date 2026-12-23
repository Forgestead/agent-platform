import { type DevOverview, type Notice, noticeHref, noticeTone, OVERVIEW_PATH } from '../../lib/dev.ts';
import { ago } from '../../lib/format.ts';
import { usePoll } from '../../lib/poll.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Badge, Empty, Loaded } from '../../ui/parts.tsx';

const KINDS: Readonly<Record<string, string>> = {
  issue: '이슈',
  research: '질의',
  workspace: '작업 공간',
  maintain: '플랫폼 관리',
  system: '시스템',
};

/** 개발 플랫폼의 알림함: 진행 안내, 끝난 일, 오류를 글까지 본다(푸시에는 건수만 온다) */
export function Notices() {
  const hub = useHub();
  const poll = usePoll(
    'notices',
    async () => {
      const [list, ov] = await Promise.all([
        hub.get<{ readonly items: readonly Notice[] }>('dev', '/api/notifications'),
        hub.get<DevOverview>('dev', OVERVIEW_PATH).catch(() => null),
      ]);
      return { items: list.items, sessions: ov?.sessions ?? [] };
    },
    10_000,
  );
  return (
    <Loaded from={poll}>
      {(d) =>
        d.items.length === 0 ? (
          <Empty>아직 알림이 없습니다.</Empty>
        ) : (
          d.items.map((n) => {
            const to = noticeHref(n.link, d.sessions);
            return (
              <div className="card" key={n.id}>
                <p className="card-title">{n.title}</p>
                {n.body !== null && <p className="notice-body">{n.body}</p>}
                <p className="muted">
                  <Badge tone={noticeTone(n.level)}>{KINDS[n.kind] ?? n.kind}</Badge> {ago(n.at)}
                  {to !== null && (
                    <>
                      {' '}
                      <a href={to}>열기</a>
                    </>
                  )}
                </p>
              </div>
            );
          })
        )
      }
    </Loaded>
  );
}
