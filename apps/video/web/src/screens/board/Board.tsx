import { PROJECT_NAME_MAX_CHARS } from '@api/limits.ts';
import { type ProjectScreen, screenPath } from '@api/screens.ts';
import { JOB_KIND_LABELS, PROJECT_STAGE_LABELS, type ProjectStage, STAGE_LABELS, STAGES } from '@api/stage-data.ts';
import type { ProjectSummary } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { ago } from '../../lib/format.ts';
import { go, onLink } from '../../lib/router.ts';
import { useLoad } from '../../lib/use-load.ts';
import { projectDialog } from '../../shell/ProjectDialog.tsx';
import { SettingsChips } from '../../shell/ProjectSettings.tsx';
import { confirmAsk } from '../../ui/confirm.tsx';
import { Logo, Plus } from '../../ui/icons.tsx';
import { toast, toastError } from '../../ui/toast.tsx';

/** 프로젝트를 열면 지금 단계의 화면으로 간다. */
const ENTRY: Readonly<Record<ProjectStage, ProjectScreen>> = {
  MATERIAL: 'materials',
  PLAN: 'plan',
  SCRIPT: 'script',
  SCENES: 'scenes',
  DONE: 'finish',
};

/** ① 프로젝트 보드: 새 프로젝트, 프로젝트 카드(단계 진행, 분류와 목표 길이, 자료 수, 검토 대기, 확인할 것, 도는 작업). */
export function Board() {
  const projects = useLoad(
    'projects',
    () => api.projects(),
    (e) => e.type === 'record' || e.type === 'job',
  );
  const list = projects.data ?? [];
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
        <div className="pgrid">
          {list.map((p) => (
            <ProjectCard key={p.id} p={p} />
          ))}
        </div>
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
      <span>「새 프로젝트」를 눌러 영상 이름, 분류(강의, 발표), 목표 길이를 정합니다.</span>
      <button className="btn primary" onClick={projectDialog.create}>
        <Plus /> 새 프로젝트
      </button>
      <ol>
        <li>
          <b>자료</b>(PDF, PPTX, 이미지)와 <b>설명</b>(txt, md: 대상, 길이, 말투, 꼭 넣을 것)을 올립니다.
        </li>
        <li>Claude 가 자료마다 요약과 쓸 만한 곳을 기록합니다.</li>
        <li>
          <b>기획</b> -&gt; <b>대본</b> -&gt; <b>장면</b> 순서로, 판마다 검수하고 승인하거나 피드백을 줍니다.
        </li>
      </ol>
    </div>
  );
}

function ProjectCard({ p }: { readonly p: ProjectSummary }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(p.name);
  const href = screenPath({ screen: ENTRY[p.stage], projectId: p.id });

  const rename = async () => {
    setRenaming(false);
    if (name.trim() === '' || name.trim() === p.name) {
      setName(p.name);
      return;
    }
    try {
      await api.renameProject(p.id, name);
    } catch (e) {
      setName(p.name);
      toastError(e);
    }
  };
  const remove = async () => {
    const yes = await confirmAsk(
      `「${p.name}」 지우기`,
      '프로젝트 폴더(자료, 설명, 단계 문서)와 기록을 모두 지웁니다. 되돌릴 수 없습니다.',
    );
    if (!yes) {
      return;
    }
    try {
      await api.deleteProject(p.id);
      toast(`「${p.name}」 을 지웠습니다.`, 'ok');
    } catch (e) {
      toastError(e);
    }
  };
  const m = p.materials;
  return (
    <div className="card pcard" onClick={() => !renaming && go({ screen: ENTRY[p.stage], projectId: p.id })}>
      <div className="ph">
        {renaming ? (
          <input
            className="in"
            value={name}
            autoFocus
            maxLength={PROJECT_NAME_MAX_CHARS}
            onChange={(e) => setName(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                void rename();
              }
              if (e.key === 'Escape') {
                setName(p.name);
                setRenaming(false);
              }
            }}
            onClick={(e) => e.stopPropagation()}
            aria-label="프로젝트 이름"
          />
        ) : (
          <a
            href={appUrl(href)}
            onClick={(e) => (e.stopPropagation(), onLink(e))}
            style={{ color: 'inherit', minWidth: 0, flex: 1, overflow: 'hidden' }}
          >
            <b title={p.name}>{p.name}</b>
          </a>
        )}
        <span className={`badge ${p.stage === 'DONE' ? 'ok' : 'info'}`}>{PROJECT_STAGE_LABELS[p.stage]}</span>
      </div>
      <Stepper p={p} />
      <div className="pm">
        <SettingsChips settings={p} />
        <span className={`chip ${m.failed > 0 ? 'err' : m.analyzing > 0 ? 'run' : ''}`}>
          <span className="dot" />
          자료 {m.total}
          {m.total > 0 && ` · 분석 끝 ${m.done}`}
          {m.analyzing > 0 && ` · 분석 중 ${m.analyzing}`}
          {m.failed > 0 && ` · 실패 ${m.failed}`}
        </span>
        <span className="chip">설명 {p.briefs}</span>
        {p.reviewPending && (
          <span className="chip wait">
            <span className="dot" />
            검토 대기
          </span>
        )}
        {p.openQuestions > 0 && (
          <span className="chip wait">
            <span className="dot" />
            확인할 것 {p.openQuestions}
          </span>
        )}
        {p.activeJob !== null && (
          <span className={`chip ${p.activeJob.status === 'RUNNING' ? 'run' : 'wait'}`}>
            <span className="dot" />
            {JOB_KIND_LABELS[p.activeJob.kind]} {p.activeJob.status === 'RUNNING' ? '도는 중' : '줄 서는 중'}
          </span>
        )}
        {p.folderMissing && <span className="chip err">폴더 없음</span>}
      </div>
      <div className="pf">
        <span>{ago(p.createdAt)} 만듦</span>
        <span style={{ flex: 1 }} />
        {p.category === 'LECTURE' && (
          <button
            className="link-btn"
            title="정리 노트로 주제별 강의 영상을 만들고 유튜브에 올립니다"
            onClick={(e) => {
              e.stopPropagation();
              go({ screen: 'lecture', projectId: p.id });
            }}
          >
            강의 영상
          </button>
        )}
        <button
          className="link-btn"
          onClick={(e) => {
            e.stopPropagation();
            setRenaming(true);
          }}
        >
          이름 바꾸기
        </button>
        <button
          className="link-btn"
          title="분류와 목표 길이를 고칩니다"
          onClick={(e) => {
            e.stopPropagation();
            projectDialog.edit(p);
          }}
        >
          설정
        </button>
        <button
          className="link-btn"
          style={{ color: 'var(--err)' }}
          onClick={(e) => {
            e.stopPropagation();
            void remove();
          }}
        >
          지우기
        </button>
      </div>
    </div>
  );
}

/** 단계 진행: 자료 -> 기획 -> 대본 -> 장면 -> 완료. 끝(초록) · 지금(보라) · 검토 대기(노랑) · 낡음(빨강). */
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
        s === null ? '아직 없음' : `${s.version}판 ${s.status === 'APPROVED' ? '승인' : s.status === 'DRAFT' ? '검토 대기' : '낡음'}`;
      return {
        label: s === null ? STAGE_LABELS[stage] : `${STAGE_LABELS[stage]} ${s.version}판`,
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
