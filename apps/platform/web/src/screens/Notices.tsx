import type { OverviewView } from '@api/overview.ts';

import { noticesOf } from '../lib/overview.ts';
import { Empty, Head } from '../ui/bits.tsx';
import { NoticeRows } from './Home.tsx';

export function Notices({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  const notices = noticesOf(view);
  return (
    <>
      <Head title="알림" sub="켜져 있는 플랫폼의 최근 알림을 새것부터 보입니다." />
      <section className="card list" aria-label="알림">
        {notices.length === 0 ? (
          <Empty title="아직 알림이 없습니다">작업이 끝나거나 막히면 여기에 쌓입니다.</Empty>
        ) : (
          <NoticeRows notices={notices} now={now} />
        )}
      </section>
    </>
  );
}
