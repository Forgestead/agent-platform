import { type Routine, schedule } from '../../lib/dev.ts';
import { ago, clip } from '../../lib/format.ts';
import { okOrThrow } from '../../lib/hub.ts';
import { usePoll } from '../../lib/poll.ts';
import { go, href } from '../../lib/route.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Empty, Loaded } from '../../ui/parts.tsx';

export function Routines() {
  const hub = useHub();
  const list = usePoll<{ readonly routines: readonly Routine[] }>('routines', () => hub.get('dev', '/api/routines'), 30_000);
  return (
    <Loaded from={list}>
      {(d) =>
        d.routines.length === 0 ? (
          <Empty>등록한 루틴이 없습니다. PC의 조사 화면에서 예약하면 여기에 나옵니다.</Empty>
        ) : (
          d.routines.map((r) => (
            <div className="card" key={r.id}>
              <p className="card-title">{r.name}</p>
              <p className="muted">
                {schedule(r)}
                {r.lastRunAt !== null && `, 마지막 실행 ${ago(r.lastRunAt)}`}
              </p>
              <p>{clip(r.question, 90)}</p>
              <div className="actions">
                <Act
                  run={async () => {
                    const res = okOrThrow(
                      await hub.form<{ ok: boolean; result: string; jobId?: number }>('dev', '/api/routines/run', { id: r.id }),
                    );
                    if (res.jobId !== undefined) {
                      go(href('dev', 'ask', res.jobId));
                    }
                    return '루틴을 실행했습니다.';
                  }}
                >
                  지금 실행
                </Act>
                {r.lastJobId !== null && (
                  <a className="btn plain" href={href('dev', 'ask', r.lastJobId)}>
                    마지막 결과
                  </a>
                )}
              </div>
            </div>
          ))
        )
      }
    </Loaded>
  );
}
