import { entryFlow, entryScreen, type Step, steps } from '@api/flow.ts';
import { screenPath } from '@api/screens.ts';
import { CATEGORY_LABELS, JOB_KIND_LABELS } from '@api/stage-data.ts';
import type { ProjectSummary } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { activeFilter, boardFilters, matches, tagKey } from '../../lib/board.ts';
import { ago } from '../../lib/format.ts';
import { speechLabel, targetLabel } from '../../lib/project-settings.ts';
import { go, onLink } from '../../lib/router.ts';
import { KEYS, readText, writeText } from '../../lib/storage.ts';
import { useLoad } from '../../lib/use-load.ts';
import { projectDialog } from '../../shell/ProjectDialog.tsx';
import { confirmAsk, confirmWithOption } from '../../ui/confirm.tsx';
import { Logo, More, Plus } from '../../ui/icons.tsx';
import { Menu } from '../../ui/Menu.tsx';
import { toast, toastError } from '../../ui/toast.tsx';
import { TopicCard } from './TopicCard.tsx';

/** ① 프로젝트 보드: 주제 후보, 새 프로젝트, 분류와 태그로 나누어 보기, 프로젝트 카드. 이름과 태그 고치기, 삭제는 카드의 메뉴에 있다. */
export function Board() {
  const projects = useLoad(
    'projects',
    () => api.projects(),
    (e) => e.type === 'record' || e.type === 'job',
  );
  const list = projects.data ?? [];
  const [saved, setSaved] = useState(() => readText(KEYS.boardFilter));
  const filters = boardFilters(list);
  const active = activeFilter(filters, saved);
  const shown = list.filter((p) => matches(p, active));
  const pick = (key: string | null) => {
    setSaved(key);
    writeText(KEYS.boardFilter, key);
  };
  return (
    <>
      <div className="head">
        <h1>프로젝트</h1>
        <span className="sub">{list.length > 0 ? `${list.length}개` : ''}</span>
        <span className="sp" />
        {/* 이름, 분류, 목표 길이를 한 창에서 정한다(`shell/ProjectDialog.tsx`) */}
        <button className="btn primary" onClick={() => projectDialog.create()}>
          <Plus /> 새 프로젝트
        </button>
      </div>
      <TopicCard />
      {projects.error !== null && <div className="callout err">{projects.error}</div>}
      {projects.loading && list.length === 0 ? (
        <div className="card">
          <div className="skel" style={{ width: '50%' }} />
        </div>
      ) : list.length === 0 ? (
        <Guide />
      ) : (
        <>
          {filters.length > 0 && (
            <div className="tagrow bfilter" role="group" aria-label="분류와 태그로 나누어 보기">
              {[{ key: null, label: '전체', count: list.length }, ...filters].map((f) => (
                <button key={f.key ?? 'all'} className="tagchip" aria-pressed={active === f.key} onClick={() => pick(f.key)}>
                  {f.label}
                  <span className="n">{f.count}</span>
                </button>
              ))}
            </div>
          )}
          <div className="pgrid">
            {shown.map((p) => (
              <ProjectCard key={p.id} p={p} pick={pick} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

function Guide() {
  return (
    <div className="card empty">
      <div className="big">
        <Logo />
      </div>
      <b>첫 영상 프로젝트를 만들어 보세요</b>
      <span>「새 프로젝트」를 눌러 이름, 분류, 목표 길이를 정하세요.</span>
      <button className="btn primary" onClick={() => projectDialog.create()}>
        <Plus /> 새 프로젝트
      </button>
      <ol>
        <li>
          <b>자료</b>(PDF, PPTX, 이미지)와 <b>설명</b>(txt, md: 대상, 길이, 말투, 꼭 넣을 것)을 올립니다.
        </li>
        <li>Claude가 자료마다 요약과 활용할 부분을 정리합니다.</li>
        <li>
          <b>기획</b>과 <b>대본</b>을 확인하고 승인하거나 피드백을 줍니다.
        </li>
        <li>
          <b>제작</b> 단계에서 AI로 만들지 직접 촬영할지 선택하고, 완성되면 유튜브에 업로드합니다.
        </li>
        <li>
          분류를 <b>강의</b>로 정하면 정리 노트를 여러 편의 영상으로 만들어 유튜브에 업로드합니다.
        </li>
      </ol>
    </div>
  );
}

function ProjectCard({ p, pick }: { readonly p: ProjectSummary; readonly pick: (key: string) => void }) {
  const list = steps(p, entryFlow(p));
  const entry = { screen: entryScreen(p), projectId: p.id };
  const at = list.find((x) => x.screen === entry.screen)!;
  const done = list.every((x) => x.state === 'done');
  const remove = async () => {
    const title = `「${p.name}」 삭제`;
    const body = '프로젝트 폴더(자료, 설명, 단계 문서)와 기록을 모두 삭제합니다. 되돌릴 수 없습니다.';
    const { uploaded } = p.lecture;
    const answer =
      uploaded === 0
        ? { yes: await confirmAsk(title, body), option: false }
        : await confirmWithOption(title, body, `유튜브에 업로드한 영상 ${uploaded}개도 삭제`);
    if (!answer.yes) {
      return;
    }
    try {
      const { hidden } = await api.deleteProject(p.id, answer.option);
      toast(
        hidden === 0
          ? `「${p.name}」 프로젝트를 삭제했습니다.`
          : `프로젝트를 삭제했습니다. 유튜브가 삭제를 거절한 영상 ${hidden}개는 비공개로 바꿨습니다. 채널에서 다시 삭제하세요.`,
        hidden === 0 ? 'ok' : 'err',
      );
    } catch (e) {
      toastError(e);
    }
  };
  const { category, materials: m } = p;
  return (
    <div className="card pcard" onClick={() => go(entry)}>
      <div className="ph">
        <a
          href={appUrl(screenPath(entry))}
          onClick={(e) => (e.stopPropagation(), onLink(e))}
          style={{ color: 'inherit', minWidth: 0, flex: 1, overflow: 'hidden' }}
        >
          <b title={p.name}>{p.name}</b>
        </a>
        <span className={`badge ${done ? 'ok' : 'info'}`}>{done ? '완료' : at.label}</span>
        <span onClick={(e) => e.stopPropagation()}>
          <Menu
            label={<More />}
            iconOnly
            title={`「${p.name}」 메뉴`}
            className="icon-btn"
            items={[
              { key: 'edit', label: '프로젝트 설정', hint: '이름, 태그, 분류, 목표 길이', onSelect: () => projectDialog.edit(p) },
              { key: 'remove', label: '삭제', danger: true, onSelect: () => void remove() },
            ]}
          />
        </span>
      </div>
      <Stepper list={list} />
      {(category !== null || p.tags.length > 0) && (
        <div className="tagrow" onClick={(e) => e.stopPropagation()}>
          {category !== null && (
            <button className="tagchip cat" title="이 분류만 보기" onClick={() => pick(`cat:${category}`)}>
              {CATEGORY_LABELS[category]}
            </button>
          )}
          {p.tags.map((t) => (
            <button key={t} className="tagchip" title="이 태그만 보기" onClick={() => pick(tagKey(t))}>
              #{t}
            </button>
          ))}
        </div>
      )}
      <div className="pinfo">
        자료 {m.total}개 · 설명 {p.briefs}개 · {targetLabel(p.targetSec)}
        {p.speechRate !== null && ` · ${speechLabel(p.speechRate)}`}
      </div>
      <Attention p={p} />
      <div className="pfoot">
        <span>{ago(p.createdAt)} 생성</span>
      </div>
    </div>
  );
}

/** 지금 볼 것만: 분석 중이거나 실패한 자료, 검토 대기, 확인할 것, 진행 중인 작업, 없어진 폴더. 없으면 아무것도 그리지 않는다. */
function Attention({ p }: { readonly p: ProjectSummary }) {
  const m = p.materials;
  const chips = [
    m.analyzing > 0 && { cls: 'run', text: `자료 분석 중 ${m.analyzing}` },
    m.failed > 0 && { cls: 'err', text: `분석 실패 ${m.failed}` },
    p.reviewPending && { cls: 'wait', text: '검토 대기' },
    p.openQuestions > 0 && { cls: 'wait', text: `확인할 일 ${p.openQuestions}` },
    p.activeJob !== null && {
      cls: p.activeJob.status === 'RUNNING' ? 'run' : 'wait',
      text: `${JOB_KIND_LABELS[p.activeJob.kind]} ${p.activeJob.status === 'RUNNING' ? '실행 중' : '대기 중'}`,
    },
    p.folderMissing && { cls: 'err', text: '폴더 없음' },
  ].filter((c) => c !== false);
  return chips.length === 0 ? null : (
    <div className="pm">
      {chips.map((c) => (
        <span key={c.text} className={`chip ${c.cls}`}>
          <span className="dot" />
          {c.text}
        </span>
      ))}
    </div>
  );
}

/** 단계 진행. 프로젝트 화면의 단계와 같은 계산(`@api/flow.ts`)이고, 상태를 이름 아래에 글로 적는다. */
function Stepper({ list }: { readonly list: readonly Step[] }) {
  return (
    <ol className="stepper" aria-label="단계 진행" style={{ gridTemplateColumns: `repeat(${list.length}, minmax(0, 1fr))` }}>
      {list.map((s) => (
        <li key={s.screen} className={`s ${s.state}`} title={s.lock ?? undefined}>
          <i />
          <b>{s.label}</b>
          <span>{s.note}</span>
        </li>
      ))}
    </ol>
  );
}
