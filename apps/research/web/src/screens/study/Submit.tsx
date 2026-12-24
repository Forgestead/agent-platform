import type { SubmissionBoard } from '@api/submission.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { shortDate } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { useProject } from '../../lib/store.ts';
import { AppLink, Empty, Skeleton } from '../../ui/bits.tsx';
import { toast } from '../../ui/toast.tsx';
import { AiUse } from './AiUse.tsx';
import { VenueModal } from './SubmitModals.tsx';
import { VenueCard } from './SubmitVenue.tsx';

export type ChangeBoard = (work: () => Promise<SubmissionBoard>, done?: string) => Promise<boolean>;

/** 투고: 투고처의 규정과 마감 일정, 양식 점검, 제출 파일, AI 활용 고지. 제출은 사람이 하고, 여기에는 제출한 기록만 남긴다. */
export function Submit({ projectId }: { readonly projectId: number }) {
  const project = useProject();
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const res = useResource(`submission:${projectId}`, (signal) => api.submission.board(projectId, signal), {
    projectId,
    kinds: ['h-submission', 'h-paper', 'h-task'],
    delay: 400,
  });
  const b = res.data;
  if (b === null) {
    return res.error === null ? <Skeleton lines={6} /> : <div className="form-err">{res.error}</div>;
  }
  const change: ChangeBoard = async (work, done) => {
    setBusy(true);
    try {
      const next = await work();
      res.mutate(() => next);
      if (done !== undefined) {
        toast(done, 'ok');
      }
      return true;
    } catch (e) {
      toast(errorText(e), 'err');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const locked = busy || (project?.closed ?? null) !== null;
  return (
    <>
      <section className="card" aria-labelledby="sub-h">
        <h1 className="card-h" id="sub-h">
          투고
          <span className="sp" />
          <button type="button" className="btn sm primary" disabled={locked} onClick={() => setAdding(true)}>
            투고처 추가
          </button>
        </h1>
        <p className="tm-note">
          공고를 읽어 규정과 마감을 정리하고, 확정한 투고본이 규정에 맞는지 점검합니다. 제출은 투고 시스템에서 직접 해 주세요.
        </p>
        {b.versions.length === 0 ? (
          <p className="tm-note">
            확정한 투고본이 없습니다. <AppLink href="/?view=paper">원고</AppLink>에서 확정하면 양식을 점검하고 파일을 다운로드할 수
            있습니다.
          </p>
        ) : (
          <ul className="pp-vers" aria-label="투고본">
            {b.versions.map((v) => (
              <li key={v.id}>
                <b>
                  투고본 {v.no}: {v.label}
                </b>
                <span className="hint">{shortDate(v.at, undefined, true)}</span>
                <span className="sp" />
                <a className="btn xs" href={appUrl(api.submission.filesUrl(projectId, v.no))} download>
                  파일 다운로드
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
      {b.venues.length === 0 ? (
        <section className="card">
          <Empty small title="투고처가 없습니다">
            <p>학회나 학술지의 공고 주소를 추가하면 규정과 마감을 정리합니다.</p>
          </Empty>
        </section>
      ) : (
        b.venues.map((v) => <VenueCard key={v.id} projectId={projectId} v={v} b={b} locked={locked} change={change} />)
      )}
      <AiUse projectId={projectId} />
      {adding ? (
        <VenueModal
          v={null}
          onClose={() => setAdding(false)}
          onSave={(input) => change(() => api.submission.add(projectId, input), '투고처를 추가했습니다. 규정을 읽고 있습니다.')}
        />
      ) : null}
    </>
  );
}
