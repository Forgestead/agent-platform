import type { OverviewView } from '@api/overview.ts';

import { noticesOf } from '../lib/overview.ts';
import { Empty, Head } from '../ui/bits.tsx';
import { NoticeRows } from './Home.tsx';

export function Notices({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  const notices = noticesOf(view);
  return (
    <>
      <Head title="알림" sub="실행 중인 플랫폼의 최근 알림을 모아 보여 줍니다." />
      <section className="card list" aria-label="알림">
        {notices.length === 0 ? (
          <Empty title="아직 알림이 없습니다">작업이 완료되거나 실패하면 여기에 표시됩니다.</Empty>
        ) : (
          <NoticeRows notices={notices} now={now} />
        )}
      </section>
    </>
  );
}
