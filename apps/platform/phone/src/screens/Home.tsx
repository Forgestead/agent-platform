import type { HubPlatformId } from '@api/mobile.ts';

import { loadDevHome } from '../lib/dev.ts';
import { EMPTY_HOME, type Get, type HomeView, mergeHome } from '../lib/home.ts';
import { errorText } from '../lib/hub.ts';
import { usePoll } from '../lib/poll.ts';
import { loadResearchHome } from '../lib/research.ts';
import { loadVideoHome } from '../lib/video.ts';
import { PLATFORM_NAMES, useApp } from '../ui/hub-context.tsx';
import { Empty, Head, HomeRow, Loaded, Note, Section } from '../ui/parts.tsx';

const LOADERS: Readonly<Record<HubPlatformId, (get: Get) => Promise<HomeView>>> = {
  dev: loadDevHome,
  research: loadResearchHome,
  video: loadVideoHome,
};

interface HomeData extends HomeView {
  readonly errors: readonly string[];
}

export function Home({ error }: { readonly error: string | null }) {
  const { hub, platforms } = useApp();
  const running = (platforms ?? []).filter((p) => p.running).map((p) => p.id);
  const home = usePoll<HomeData>(
    `home:${running.join()}`,
    async () => {
      const errors: string[] = [];
      const views = await Promise.all(
        running.map((id) =>
          LOADERS[id]((path) => hub.get(id, path)).catch((e: unknown) => {
            errors.push(`${PLATFORM_NAMES[id]}: ${errorText(e)}`);
            return EMPTY_HOME;
          }),
        ),
      );
      return { ...mergeHome(views), errors };
    },
    (d) => (d !== null && d.live.length > 0 ? 6000 : 12_000),
  );
  if (platforms === null) {
    return (
      <>
        <Head title="Forgestead" />
        <main>
          {error === null ? <div className="loading" role="status" aria-label="불러오는 중" /> : <Note tone="fail">{error}</Note>}
        </main>
      </>
    );
  }
  const off = platforms.filter((p) => !p.running);
  return (
    <>
      <Head title="Forgestead" />
      <main>
        {error !== null && <Note tone="fail">{error}</Note>}
        {platforms.length === 0 && (
          <Empty>아직 보일 플랫폼이 없습니다. PC에서 개발, 연구, 영상 플랫폼 가운데 하나를 켜면 여기에 나옵니다.</Empty>
        )}
        {off.length > 0 && <Note>PC에서 꺼져 있음: {off.map((p) => PLATFORM_NAMES[p.id]).join(', ')}</Note>}
        {running.length > 0 && (
          <Loaded from={home}>
            {(d) => (
              <>
                {d.errors.map((e) => (
                  <Note key={e} tone="fail">
                    {e}
                  </Note>
                ))}
                <Section title={`확인할 일 ${d.todo.length}`}>
                  {d.todo.length === 0 ? (
                    <Empty>기다리는 일이 없습니다.</Empty>
                  ) : (
                    d.todo.map((i) => <HomeRow key={i.platform + i.key} item={i} />)
                  )}
                </Section>
                <Section title={`실행 중인 작업 ${d.live.length}`}>
                  {d.live.length === 0 ? (
                    <Empty>지금 실행 중인 작업이 없습니다.</Empty>
                  ) : (
                    d.live.map((i) => <HomeRow key={i.platform + i.key} item={i} />)
                  )}
                </Section>
                {d.recent.length > 0 && (
                  <Section title="최근 끝난 작업">
                    {d.recent.map((i) => (
                      <HomeRow key={i.platform + i.key} item={i} />
                    ))}
                  </Section>
                )}
              </>
            )}
          </Loaded>
        )}
      </main>
    </>
  );
}
