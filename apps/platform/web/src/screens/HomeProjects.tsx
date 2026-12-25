import type { OverviewView } from '@api/overview.ts';
import type { Project } from '@forgestead/contract/status.ts';
import { useState } from 'react';

import { ago, type From, projectsOf } from '../lib/overview.ts';
import { type Recap, recapOf, touchVisit } from '../lib/recap.ts';
import { Icon, PlatformIcon, PlatformName, tint } from '../ui/bits.tsx';

const SHOWN = 6;
const AUTO = { on: { label: '자동 진행', tone: 'ok' }, paused: { label: '일시정지', tone: 'warn' }, off: null } as const;

/** 모든 플랫폼의 프로젝트: 어느 단계인지, 지금 무엇을 하는지, 다음에 할 일. 단계의 이름은 플랫폼이 정한다. */
export function Projects({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  const [all, setAll] = useState(false);
  // `now` 는 30초마다 바뀐다. 홈을 열어 둔 동안은 계속 본 것으로 친다
  const recap = recapOf(view, touchVisit(now));
  const list = projectsOf(view);
  if (list === null) {
    return null;
  }
  return (
    <section className="card projects" aria-label="프로젝트">
      <h2>
        프로젝트 <span className="c">{list.length}</span>
        {recap === null ? null : <RecapLine recap={recap} now={now} />}
      </h2>
      {list.length === 0 ? (
        <p className="blank">진행 중인 프로젝트가 없습니다. 아래에서 플랫폼을 선택해 시작하세요.</p>
      ) : (
        <ul className="rows">
          {(all ? list : list.slice(0, SHOWN)).map((p) => (
            <Row key={`${p.platform.id} ${p.id}`} p={p} now={now} />
          ))}
        </ul>
      )}
      {list.length > SHOWN ? (
        <button type="button" className="btn sm more" onClick={() => setAll(!all)}>
          {all ? '접기' : `${list.length - SHOWN}개 더 보기`}
        </button>
      ) : null}
    </section>
  );
}

function RecapLine({ recap, now }: { readonly recap: Recap; readonly now: number }) {
  const facts = [
    recap.done > 0 && `완료 ${recap.done}건`,
    recap.failed > 0 && `실패 ${recap.failed}건`,
    recap.turns > 0 && `새로 확인할 일 ${recap.turns}건`,
  ].filter(Boolean);
  return (
    <span className="recap">
      지난 방문({ago(recap.since, now)}) 이후 {facts.join(', ')}
    </span>
  );
}

function Row({ p, now }: { readonly p: From<Project>; readonly now: number }) {
  const auto = p.auto === null ? null : AUTO[p.auto];
  return (
    <li className="proj" style={tint(p.platform)}>
      <a className="name" href={p.href}>
        <PlatformIcon p={p.platform} />
        <span className="b">
          <span className="t">{p.title}</span>
          <span className="m">
            <PlatformName p={p.platform} />, {ago(p.at, now)}
          </span>
        </span>
      </a>
      <div className="where">
        {p.step === null ? null : <Steps steps={p.steps} step={p.step} />}
        {p.now === null ? null : (
          <span className="m line1" title={p.now}>
            {p.now}
          </span>
        )}
      </div>
      <div className="next">
        {p.next === null ? (
          <span className="m">{p.now === null ? '예정된 작업 없음' : '확인할 일 없음'}</span>
        ) : p.next.mine ? (
          <a className="btn sm" href={p.next.href}>
            <span className="line1">{p.next.text}</span>
            <Icon d="M9 6l6 6-6 6" size={14} />
          </a>
        ) : (
          <span className="m line1" title={p.next.text}>
            다음: {p.next.text}
          </span>
        )}
      </div>
      <span className="auto">{auto === null ? null : <span className={`badge ${auto.tone}`}>{auto.label}</span>}</span>
    </li>
  );
}

function Steps({ steps, step }: { readonly steps: readonly string[]; readonly step: number }) {
  return (
    <>
      <span className="track" role="img" aria-label={`${steps.length}단계 중 ${step + 1}단계, ${steps[step]}`}>
        {steps.map((s, i) => (
          <i key={s} className={i < step ? 'past' : i === step ? 'at' : ''} title={s} />
        ))}
      </span>
      <span className="stage">
        <b>{steps[step]}</b> {step + 1}/{steps.length}
      </span>
    </>
  );
}
