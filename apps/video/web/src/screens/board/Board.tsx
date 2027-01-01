import { screenPath, type ScreenRoute } from '@api/screens.ts';
import { JOB_KIND_LABELS } from '@api/stage-data.ts';
import type { PlaylistNext, ProjectSummary } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { activeFilter, boardFilters, matches, tagKey } from '../../lib/board.ts';
import { ago } from '../../lib/format.ts';
import { go, onLink } from '../../lib/router.ts';
import { KEYS, readText, writeText } from '../../lib/storage.ts';
import { useLoad } from '../../lib/use-load.ts';
import { projectDialog } from '../../shell/ProjectDialog.tsx';
import { progressText } from '../../shell/ProjectHead.tsx';
import { confirmAsk, confirmWithOption } from '../../ui/confirm.tsx';
import { Logo, More, Plus } from '../../ui/icons.tsx';
import { Menu } from '../../ui/Menu.tsx';
import { toast, toastError } from '../../ui/toast.tsx';
import { ProgressBar } from '../playlist/PlaylistCard.tsx';
import { Thumb } from '../playlist/VideoRow.tsx';
import { TopicCard } from './TopicCard.tsx';

/** ① 프로젝트 보드: 주제 후보, 새 프로젝트, 태그로 나누어 보기, 프로젝트(재생목록 하나) 카드. 이름과 태그 고치기, 삭제는 카드의 메뉴에 있다. */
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
        {/* 이름, 목소리, 목표 길이를 한 창에서 정한다(`shell/ProjectDialog.tsx`) */}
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
            <div className="tagrow bfilter" role="group" aria-label="태그로 나누어 보기">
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
      <b>첫 프로젝트를 만들어 보세요</b>
      <span>프로젝트 하나가 유튜브 재생목록 하나입니다. 그 안에 영상을 계속 추가합니다.</span>
      <button className="btn primary" onClick={() => projectDialog.create()}>
        <Plus /> 새 프로젝트
      </button>
      <ol>
        <li>
          <b>영상 추가</b>에서 자료(노트, PDF, PPTX, 이미지)를 넣으면 AI가 영상 여러 개로 나누고 제목을 추천합니다.
        </li>
        <li>만들 영상을 선택하면 대본과 화면을 만들고 AI 음성을 입힙니다.</li>
        <li>
          <b>공개 준비</b>에서 썸네일과 제목을 선택하고 유튜브에 비공개로 업로드합니다.
        </li>
        <li>주제를 직접 입력하거나, 이미 만든 영상 파일을 넣을 수도 있습니다.</li>
      </ol>
    </div>
  );
}

function ProjectCard({ p, pick }: { readonly p: ProjectSummary; readonly pick: (key: string) => void }) {
  const entry: ScreenRoute = { screen: 'playlist', projectId: p.id };
  const { lecture } = p;
  const next = lecture.next;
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
  return (
    <div className="card pcard" onClick={() => go(entry)}>
      <div className="stack">
        <Thumb url={p.coverUrl} />
      </div>
      <div className="ph">
        <a
          href={appUrl(screenPath(entry))}
          onClick={(e) => (e.stopPropagation(), onLink(e))}
          style={{ color: 'inherit', minWidth: 0, flex: 1, overflow: 'hidden' }}
        >
          <b title={p.name}>{p.name}</b>
        </a>
        <span onClick={(e) => e.stopPropagation()}>
          <Menu
            label={<More />}
            iconOnly
            title={`「${p.name}」 메뉴`}
            className="icon-btn"
            items={[
              { key: 'edit', label: '프로젝트 설정', hint: '이름, 태그, 목소리, 목표 길이', onSelect: () => projectDialog.edit(p) },
              { key: 'remove', label: '삭제', danger: true, onSelect: () => void remove() },
            ]}
          />
        </span>
      </div>
      <ProgressBar total={lecture.episodes} made={lecture.videos} published={lecture.published} />
      <div className="pinfo">{progressText(p)}</div>
      {p.tags.length > 0 && (
        <div className="tagrow" onClick={(e) => e.stopPropagation()}>
          {p.tags.map((t) => (
            <button key={t} className="tagchip" title="이 태그만 보기" onClick={() => pick(tagKey(t))}>
              #{t}
            </button>
          ))}
        </div>
      )}
      <Attention p={p} />
      <div className="pfoot">
        {next === null ? (
          <span>{lecture.episodes === 0 ? '다음: 영상 추가' : `${ago(p.createdAt)} 생성`}</span>
        ) : (
          <>
            {lecture.waiting > 0 && <span className="badge wait">확인할 일 {lecture.waiting}</span>}
            <span className="pnext">{next.kind === 'start' ? `다음: ${next.text}` : next.text}</span>
            <a
              className={`btn sm${next.kind === 'wait' || next.kind === 'err' ? ' primary' : ''}`}
              href={appUrl(screenPath(next.route))}
              onClick={(e) => (e.stopPropagation(), onLink(e))}
              aria-label={`「${p.name}」 ${NEXT_LABELS[next.kind]}`}
            >
              {NEXT_LABELS[next.kind]}
            </a>
          </>
        )}
      </div>
    </div>
  );
}

const NEXT_LABELS: Readonly<Record<PlaylistNext['kind'], string>> = {
  wait: '확인하기',
  err: '확인하기',
  run: '진행 보기',
  start: '시작하기',
};

/** 지금 볼 것만: 분석 중이거나 실패한 자료, 진행 중인 작업, 없어진 폴더. 사람이 볼 차례는 아래 줄이 맡는다. 없으면 아무것도 그리지 않는다. */
function Attention({ p }: { readonly p: ProjectSummary }) {
  const m = p.materials;
  const chips = [
    m.analyzing > 0 && { cls: 'run', text: `자료 분석 중 ${m.analyzing}` },
    m.failed > 0 && { cls: 'err', text: `분석 실패 ${m.failed}` },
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
