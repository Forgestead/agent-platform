import type { DevicePlatform, HubPlatformId } from '@api/mobile.ts';

import { loadDevHome } from '../lib/dev.ts';
import { countOf, EMPTY_HOME, type Get, type HomeItem, type HomeView, mergeHome, quickStarts } from '../lib/home.ts';
import { errorText } from '../lib/hub.ts';
import { usePoll } from '../lib/poll.ts';
import { loadResearchHome } from '../lib/research.ts';
import { loadVideoHome } from '../lib/video.ts';
import { PLATFORM_NAMES, useApp } from '../ui/hub-context.tsx';
import { Icon, Tile } from '../ui/icons.tsx';
import { Badge, Blank, Head, HomeRow, Loaded, Note, Section } from '../ui/parts.tsx';
import { Meter } from '../ui/Usage.tsx';

const LOADERS: Readonly<Record<HubPlatformId, (get: Get) => Promise<HomeView>>> = {
  dev: loadDevHome,
  research: loadResearchHome,
  video: loadVideoHome,
};

interface HomeData extends HomeView {
  readonly errors: readonly string[];
}

export function Home({ error }: { readonly error: string | null }) {
  const { hub, platforms, overview } = useApp();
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
  const d = home.data;
  const windows = overview?.usage?.windows ?? [];
  return (
    <>
      {d === null || running.length === 0 ? (
        <Head title="Forgestead" />
      ) : d.todo.length > 0 ? (
        <Head title={`확인할 일 ${d.todo.length}건`} sub="승인하거나 답변하면 Claude가 이어서 진행합니다." />
      ) : (
        <Head
          title="확인할 일이 없습니다"
          sub={d.live.length > 0 ? `작업 ${d.live.length}건을 실행 중입니다.` : '새 작업을 시작해 보세요.'}
        />
      )}
      <main>
        {error !== null && <Note tone="fail">{error}</Note>}
        {platforms.length === 0 && <Blank icon="home">설치한 플랫폼이 없습니다. PC의 「플랫폼」 화면에서 설치하면 여기에 나옵니다.</Blank>}
        {platforms.length > 0 && (
          <div className="hubs">
            {platforms.map((p) => (
              <Hub key={p.id} p={p} home={d} />
            ))}
          </div>
        )}
        {windows.length > 0 && (
          <a className="usage" href="#/settings">
            <span className="usage-title">
              Claude 사용량
              <Icon name="chevron" className="chevron" />
            </span>
            {windows.map((w) => (
              <Meter key={w.id} w={w} />
            ))}
          </a>
        )}
        {running.length > 0 && <Loaded from={home}>{(v) => <Lists d={v} running={running} />}</Loaded>}
      </main>
    </>
  );
}

function Hub({ p, home }: { readonly p: DevicePlatform; readonly home: HomeView | null }) {
  const { todo, live } = countOf(home ?? EMPTY_HOME, p.id);
  return (
    <a className={p.running ? 'hub' : 'hub off'} href={`#/${p.id}`}>
      <Tile platform={p.id} />
      {PLATFORM_NAMES[p.id]}
      {!p.running ? (
        <Badge tone="muted">중지됨</Badge>
      ) : todo > 0 ? (
        <Badge tone="wait">확인 {todo}</Badge>
      ) : live > 0 ? (
        <Badge tone="run">실행 {live}</Badge>
      ) : (
        <Badge tone="muted">대기</Badge>
      )}
    </a>
  );
}

function Lists({ d, running }: { readonly d: HomeData; readonly running: readonly HubPlatformId[] }) {
  const rows = (items: readonly HomeItem[]) => items.map((i) => <HomeRow key={i.platform + i.key} item={i} />);
  return (
    <>
      {d.errors.map((e) => (
        <Note key={e} tone="fail">
          {e}
        </Note>
      ))}
      {d.todo.length > 0 && (
        <Section title="확인할 일" count={d.todo.length}>
          {rows(d.todo)}
        </Section>
      )}
      {d.live.length > 0 && (
        <Section title="실행 중" count={d.live.length}>
          {rows(d.live)}
        </Section>
      )}
      <Section title="새 작업">
        <div className="quick">
          {quickStarts(running).map((q) => (
            <a key={q.href} href={q.href}>
              <span className="tile" data-tint={q.platform}>
                <Icon name={q.icon} />
              </span>
              {q.label}
            </a>
          ))}
        </div>
      </Section>
      {d.recent.length > 0 && <Section title="최근 완료">{rows(d.recent)}</Section>}
    </>
  );
}
