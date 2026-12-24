import type { OverviewView } from '@api/overview.ts';
import { useEffect, useState } from 'react';

import { useOverview } from './lib/use-overview.ts';
import { Home } from './screens/Home.tsx';
import { Mobile } from './screens/Mobile.tsx';
import { Notices } from './screens/Notices.tsx';
import { PlatformOff } from './screens/PlatformOff.tsx';
import { Platforms } from './screens/Platforms.tsx';
import { Search } from './screens/Search.tsx';
import { Settings } from './screens/Settings.tsx';
import { Empty } from './ui/bits.tsx';

/** 틀의 화면은 주소마다 문서를 새로 읽는다(플랫폼으로 오갈 때와 같게). 그래서 화면 전환 코드가 없다. */
export function App() {
  const { view, offline } = useOverview();
  if (view === null) {
    return (
      <main>
        {offline ? (
          <Empty title="Forgestead에 연결할 수 없습니다">Forgestead가 실행 중인지 확인하세요. 연결되면 자동으로 열립니다.</Empty>
        ) : null}
      </main>
    );
  }
  return (
    <main>
      <Screen view={view} path={location.pathname} />
    </main>
  );
}

function Screen({ view, path }: { readonly view: OverviewView; readonly path: string }) {
  const now = useNow();
  const first = path.split('/')[1] ?? '';
  const platform = view.platforms.find((p) => p.id === first);
  const title =
    platform?.name ?? { search: '검색', notices: '알림', mobile: '모바일 연동', platforms: '플랫폼', settings: '설정' }[first] ?? '홈';
  useEffect(() => {
    document.title = `${title} · Forgestead`;
  }, [title]);
  if (platform !== undefined) {
    return <PlatformOff p={platform} />;
  }
  switch (first) {
    case 'search':
      return <Search view={view} now={now} />;
    case 'notices':
      return <Notices view={view} now={now} />;
    case 'mobile':
      return <Mobile view={view} now={now} />;
    case 'platforms':
      return <Platforms view={view} now={now} />;
    case 'settings':
      return <Settings view={view} now={now} />;
    default:
      return <Home view={view} now={now} />;
  }
}

/** 「3분 전」을 다시 그리는 시계 */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
