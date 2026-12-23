import { type ProjectScreen, screenPath } from '@api/screens.ts';
import { CATEGORY_LABELS, JOB_KIND_LABELS, PROJECT_STAGE_LABELS, type ProjectStage, STAGE_LABELS, STAGES } from '@api/stage-data.ts';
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
import { confirmAsk } from '../../ui/confirm.tsx';
import { Logo, More, Plus, Video } from '../../ui/icons.tsx';
import { Menu } from '../../ui/Menu.tsx';
import { toast, toastError } from '../../ui/toast.tsx';

/** 프로젝트를 열면 지금 단계의 화면으로 간다. */
const ENTRY: Readonly<Record<ProjectStage, ProjectScreen>> = {
  MATERIAL: 'materials',
  PLAN: 'plan',
  SCRIPT: 'script',
  SCENES: 'scenes',
  DONE: 'finish',
};

/** ① 프로젝트 보드: 새 프로젝트, 분류와 태그로 나누어 보기, 프로젝트 카드. 이름과 태그 고치기, 삭제는 카드의 메뉴에 있다. */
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
        <a className="btn" href={appUrl('/settings')} onClick={onLink} title="AI 목소리 키와 유튜브 연결">
          설정
        </a>
        {/* 이름, 분류, 목표 길이를 한 창에서 정한다(`shell/ProjectDialog.tsx`) */}
        <button className="btn primary" onClick={projectDialog.create}>
          <Plus /> 새 프로젝트
        </button>
      </div>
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
      <button className="btn primary" onClick={projectDialog.create}>
        <Plus /> 새 프로젝트
      </button>
      <ol>
        <li>
          <b>자료</b>(PDF, PPTX, 이미지)와 <b>설명</b>(txt, md: 대상, 길이, 말투, 꼭 넣을 것)을 올립니다.
        </li>
        <li>Claude가 자료마다 요약과 활용할 부분을 정리합니다.</li>
        <li>
          <b>기획</b> -&gt; <b>대본</b> -&gt; <b>장면</b> 순서로 확인하고 승인하거나 피드백을 줍니다.
        </li>
      </ol>
    </div>
  );
}

function ProjectCard({ p, pick }: { readonly p: ProjectSummary; readonly pick: (key: string) => void }) {
  const entry = { screen: ENTRY[p.stage], projectId: p.id };
  const remove = async () => {
    const yes = await confirmAsk(
      `「${p.name}」 삭제`,
      '프로젝트 폴더(자료, 설명, 단계 문서)와 기록을 모두 삭제합니다. 되돌릴 수 없습니다.',
      '삭제',
    );
    if (!yes) {
      return;
    }
    try {
      await api.deleteProject(p.id);
      toast(`「${p.name}」 프로젝트를 삭제했습니다.`, 'ok');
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
        <span className={`badge ${p.stage === 'DONE' ? 'ok' : 'info'}`}>{PROJECT_STAGE_LABELS[p.stage]}</span>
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
      <Stepper p={p} />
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
        <span style={{ flex: 1 }} />
        {category === 'LECTURE' && (
          <a
            className="btn sm"
            href={appUrl(screenPath({ screen: 'lecture', projectId: p.id }))}
            title="정리 노트를 주제별 영상으로 만들어 유튜브에 업로드합니다"
            onClick={(e) => (e.stopPropagation(), onLink(e))}
          >
            <Video /> 강의 영상
          </a>
        )}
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

/** 단계 진행: 자료 -> 기획 -> 대본 -> 장면 -> 완료. 끝(초록) · 지금(보라) · 검토 대기(노랑) · 업데이트 필요(빨강). */
function Stepper({ p }: { readonly p: ProjectSummary }) {
  const m = p.materials;
  const steps: { label: string; cls: string; title: string }[] = [
    {
      label: '자료',
      cls: p.stage === 'MATERIAL' ? 'cur' : m.total + p.briefs > 0 ? 'done' : '',
      title: `자료 ${m.total}개, 설명 ${p.briefs}개`,
    },
    ...STAGES.map((stage) => {
      const s = p.stages[stage];
      const cls =
        s?.status === 'APPROVED'
          ? 'done'
          : s?.status === 'DRAFT'
            ? 'wait'
            : s?.status === 'STALE'
              ? 'stale'
              : p.stage === stage
                ? 'cur'
                : '';
      const state =
        s === null
          ? '아직 없음'
          : `버전 ${s.version}, ${s.status === 'APPROVED' ? '승인됨' : s.status === 'DRAFT' ? '검토 대기' : '업데이트 필요'}`;
      return {
        label: s === null ? STAGE_LABELS[stage] : `${STAGE_LABELS[stage]} v${s.version}`,
        cls,
        title: `${STAGE_LABELS[stage]}: ${state}`,
      };
    }),
    { label: '완료', cls: p.stage === 'DONE' ? 'done' : '', title: '장면까지 승인하면 완료' },
  ];
  return (
    <div className="stepper" aria-label="단계 진행">
      {steps.map((s) => (
        <div key={s.label} className={`s ${s.cls}`} title={s.title}>
          <i />
          <span>{s.label}</span>
        </div>
      ))}
    </div>
  );
}
