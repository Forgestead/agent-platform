import type { HubPlatformId } from '@api/mobile.ts';
import { useState } from 'react';

import { ago } from '../lib/format.ts';
import { type HomeItem, type HomeProject, homeView, quickStarts } from '../lib/home.ts';
import { Fold, Folds, Steps } from '../ui/Decide.tsx';
import { PLATFORM_NAMES, useApp } from '../ui/hub-context.tsx';
import { Icon, Tile } from '../ui/icons.tsx';
import { Blank, Head, More, Note, Section } from '../ui/parts.tsx';
import { Sheet } from '../ui/Sheet.tsx';
import { TodoFirst, TodoRow } from '../ui/Todo.tsx';

/** 큰 카드 아래에 이어 보이는 확인할 일의 수. 나머지는 누르면 편다 */
const TODO_SHOWN = 4;
/** 실행 중인 일을 접지 않고 보이는 수 */
const LIVE_SHOWN = 3;

/** 홈: 지금 정할 것, 프로젝트가 어디까지 왔는지, 실행 중인 일. 나머지는 접는다 */
export function Home({ error }: { readonly error: string | null }) {
  const { platforms, overview } = useApp();
  if (platforms === null || overview === null) {
    return (
      <>
        <Head title="Forgestead" />
        <main>
          {error === null ? <div className="loading" role="status" aria-label="불러오는 중" /> : <Note tone="fail">{error}</Note>}
        </main>
      </>
    );
  }
  const running = platforms.filter((p) => p.running).map((p) => p.id);
  const off = platforms.filter((p) => !p.running);
  const { todo, projects, live, done } = homeView(overview.home);
  const [first, ...rest] = todo;
  return (
    <>
      <Head title={todo.length > 0 ? `확인할 일 ${todo.length}건` : '확인할 일이 없습니다'}>
        {running.length > 0 && <NewWork running={running} />}
      </Head>
      <main>
        {error !== null && <Note tone="fail">{error}</Note>}
        {platforms.length === 0 && <Blank icon="home">설치한 플랫폼이 없습니다. PC의 「설정」에서 설치하면 여기에 나옵니다.</Blank>}
        {off.length > 0 && <Note>{off.map((p) => PLATFORM_NAMES[p.id]).join(', ')} 플랫폼이 중지되어 있습니다.</Note>}
        {first !== undefined && (
          <div className="section">
            <TodoFirst item={first} mixed />
            <More items={rest} max={TODO_SHOWN}>
              {(i) => <TodoRow key={i.platform + i.id} item={i} tile />}
            </More>
          </div>
        )}
        {projects.length > 0 && (
          <Section title="프로젝트">
            {projects.map((p) => (
              <ProjectCard key={p.platform + p.id} p={p} />
            ))}
          </Section>
        )}
        {live.length > 0 && (
          <Section title="실행 중" count={live.length}>
            <Lines items={live.slice(0, LIVE_SHOWN)} />
            {live.length > LIVE_SHOWN && (
              <Folds>
                <Fold title={`${live.length - LIVE_SHOWN}건 더 보기`}>
                  <Lines items={live.slice(LIVE_SHOWN)} />
                </Fold>
              </Folds>
            )}
          </Section>
        )}
        {done.length > 0 && (
          <Folds>
            <Fold title="최근 완료" note={ago(done[0]!.at)}>
              <Lines items={done} />
            </Fold>
          </Folds>
        )}
        {todo.length + projects.length + live.length === 0 && running.length > 0 && (
          <Blank icon="check">진행 중인 일도 없습니다. 오른쪽 위의 「새 작업」에서 시작하세요.</Blank>
        )}
      </main>
    </>
  );
}

function NewWork({ running }: { readonly running: readonly HubPlatformId[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="head-btn" onClick={() => setOpen(true)}>
        <Icon name="plus" /> 새 작업
      </button>
      {open && (
        <Sheet title="새 작업" close={() => setOpen(false)}>
          <div className="choices">
            {quickStarts(running).map((q) => (
              <a key={q.href} href={q.href}>
                <span className="tile" data-tint={q.platform}>
                  <Icon name={q.icon} />
                </span>
                <span>{q.label}</span>
              </a>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );
}

function ProjectCard({ p }: { readonly p: HomeProject }) {
  const body = (
    <>
      <span className="project-top">
        <Tile platform={p.platform} />
        <span className="row-main">
          <b>{p.title}</b>
          {p.now !== null && <small>{p.now}</small>}
        </span>
        {p.step !== null && <span className="project-step">{p.steps[p.step]}</span>}
      </span>
      {p.step !== null && p.steps.length > 0 && <Steps steps={p.steps} step={p.step} />}
      {p.next !== null && (
        <span className="project-next">
          <b>확인할 일</b> {p.next}
        </span>
      )}
    </>
  );
  return p.href === null ? (
    <div className="card project" data-tint={p.platform}>
      {body}
    </div>
  ) : (
    <a className="card project" data-tint={p.platform} href={p.href}>
      {body}
    </a>
  );
}

/** 읽기만 하는 줄. 배지 없이 제목과 시각만 */
function Lines({ items }: { readonly items: readonly HomeItem[] }) {
  return (
    <div className="lines">
      {items.map((i) => {
        const body = (
          <>
            <i className="dot" data-tint={i.platform} role="img" aria-label={PLATFORM_NAMES[i.platform]} />
            <span className="line-title">{i.title}</span>
            <time>{i.ask === '' ? ago(i.at) : i.ask}</time>
          </>
        );
        return i.href === null ? (
          <span key={i.platform + i.id}>{body}</span>
        ) : (
          <a key={i.platform + i.id} href={i.href}>
            {body}
          </a>
        );
      })}
    </div>
  );
}
