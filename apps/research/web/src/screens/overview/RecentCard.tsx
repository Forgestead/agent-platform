import type { RecapView } from '@api/harness.ts';
import type { TimelineItem } from '@api/views.ts';
import { useEffect, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { ago } from '../../lib/format.ts';
import { awayText } from '../../lib/recap.ts';
import { AppLink, JobBadge } from '../../ui/bits.tsx';
import { Modal } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';
import { RecapBody } from './RecapBody.tsx';
import { recapLines, type RecentLine, timelineLines } from './recent.ts';
import { useClaimNames } from './use-claims.ts';

/**
 * 「최근 달라진 것」 세 줄. 마지막으로 본 뒤에 바뀐 것이 있으면 그것을, 없으면 최근 작업을 보인다. 전부는 창과 연구 일지에서 본다.
 */
export function RecentCard({ projectId, timeline }: { readonly projectId: number; readonly timeline: readonly TimelineItem[] }) {
  const [recap, setRecap] = useState<RecapView | null>(null);
  const [open, setOpen] = useState(false);
  const names = useClaimNames(projectId);
  useEffect(() => {
    let live = true;
    setRecap(null);
    // 읽지 못해도 최근 작업을 보인다. 다음에 열 때 다시 본다
    void api.harness.visit(projectId).then(
      (v) => (live ? setRecap(v.recap) : undefined),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [projectId]);
  const confirm = async () => {
    try {
      await api.harness.visitDone(projectId);
      setOpen(false);
      setRecap(null);
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };
  const lines: readonly RecentLine[] = recap === null ? timelineLines(timeline) : recapLines(recap);
  return (
    <section className="card" aria-labelledby="ov-recent-h">
      <h2 className="card-h" id="ov-recent-h">
        최근 달라진 것{recap === null ? null : <span className="sub">{awayText(recap)}</span>}
        <span className="sp" />
        <AppLink href="/?view=journal" className="btn sm ghost">
          연구 일지
        </AppLink>
      </h2>
      {lines.length === 0 ? <p className="hint">아직 기록이 없습니다.</p> : null}
      <ul className="rl">
        {lines.map((l) => (
          <li key={l.key}>
            <span>{l.text}</span>
            {l.status === null ? null : <JobBadge status={l.status} />}
            {l.at === null ? null : <small>{ago(l.at)}</small>}
          </li>
        ))}
      </ul>
      {recap === null ? null : (
        <button type="button" className="more-btn" onClick={() => setOpen(true)}>
          모두 보기
        </button>
      )}
      {recap === null ? null : (
        <Modal
          open={open}
          onClose={() => setOpen(false)}
          title={`최근 달라진 것(${awayText(recap)})`}
          wide
          footer={
            <button type="button" className="btn primary" onClick={() => void confirm()}>
              확인했습니다
            </button>
          }
        >
          <RecapBody r={recap} names={names} />
        </Modal>
      )}
    </section>
  );
}
