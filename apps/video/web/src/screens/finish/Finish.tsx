import type { EpisodeView } from '@api/lecture.ts';
import { screenPath } from '@api/screens.ts';
import { type Production, PRODUCTION_LABELS, PRODUCTIONS, type ScriptData, STAGE_LABELS } from '@api/stage-data.ts';
import type { ProjectDetail } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { seconds } from '../../lib/format.ts';
import { isBusy, LONG_SCRIPT_SEC } from '../../lib/lecture.ts';
import { onLink } from '../../lib/router.ts';
import { aboutProject, useLoad } from '../../lib/use-load.ts';
import { confirmAsk } from '../../ui/confirm.tsx';
import { Check, SCREEN_ICONS } from '../../ui/icons.tsx';
import { toast, toastError } from '../../ui/toast.tsx';
import { SettingsCard } from '../video/SettingsCard.tsx';
import { VideoCard } from '../video/VideoCard.tsx';
import { OwnVideoButton } from './OwnVideo.tsx';
import { Shoot } from './Shoot.tsx';

/**
 * 제작: 승인한 대본을 영상으로 만든다. 「AI 제작」은 화면을 코드로 그려 AI 음성을 입히고, 「직접 촬영」은 장면과 준비 목록을
 * 보고 찍은 뒤 완성 파일을 넣는다. 어느 쪽이든 영상이 생기면 업로드 단계로 간다.
 */
export function Finish({ detail }: { readonly detail: ProjectDetail }) {
  const p = detail.project;
  const scenes = useLoad(`stage:${p.id}:SCENES`, () => api.stage(p.id, 'SCENES'), aboutProject(p.id));
  const lecture = useLoad(`lecture:${p.id}`, () => api.lecture(p.id), aboutProject(p.id));
  const head = (
    <div className="head">
      <h1>제작</h1>
      <span className="sub">승인한 대본을 영상으로 만듭니다</span>
    </div>
  );
  const error = scenes.error ?? lecture.error;
  if (scenes.data === null || lecture.data === null) {
    return (
      <>
        {head}
        {error !== null ? (
          <div className="callout err">{error}</div>
        ) : (
          <div className="card">
            <div className="skel" style={{ width: '45%' }} />
          </div>
        )}
      </>
    );
  }
  const video = lecture.data.episodes.find((e) => e.source === 'SCRIPT') ?? null;
  const script = scenes.data.upstream.script;
  if (script === null && video === null) {
    return (
      <>
        {head}
        <ScriptFirst detail={detail} />
      </>
    );
  }
  const made = video !== null && video.videoSec !== null;
  return (
    <>
      {head}
      {p.closed && <Closed projectId={p.id} />}
      <Picker projectId={p.id} production={p.production} video={video} />
      {p.production === 'AI' && script !== null && (
        <AiNotes video={video} scriptVersion={script.version} readingSec={(script.data as ScriptData).readingTotalSec} />
      )}
      {video !== null && <VideoCard ep={video} screen="finish" />}
      {made && !p.closed && video.youtube?.privacy !== 'public' && (
        <div className="callout info">
          <span style={{ flex: 1 }}>
            {video.status === 'UPLOADED'
              ? '비공개로 업로드했습니다. 업로드 단계에서 확인하고 공개하세요.'
              : '영상이 완성되었습니다. 확인한 뒤 공개 준비 단계에서 썸네일과 제목을 선택하세요.'}
          </span>
          <a
            className="btn sm primary"
            href={appUrl(
              screenPath({
                screen: 'video',
                projectId: p.id,
                episodeId: video.id,
                step: video.status === 'UPLOADED' ? 'upload' : 'publish',
              }),
            )}
            onClick={onLink}
          >
            {video.status === 'UPLOADED' ? '업로드로' : '공개 준비로'}
          </a>
        </div>
      )}
      {p.production === 'SHOOT' && (
        <>
          {video === null && script !== null && <OwnVideoCard projectId={p.id} />}
          <Shoot detail={detail} view={scenes.data} />
        </>
      )}
      {p.production !== null && (
        <SettingsCard
          projectId={p.id}
          projectName={p.name}
          settings={lecture.data.settings}
          single
          show={p.production === 'AI' ? ['approveScripts', 'checkVideo', 'approvePublish', 'makeShorts'] : ['approvePublish']}
        />
      )}
      {!p.closed && p.lecture.uploaded === 0 && <CloseRow projectId={p.id} />}
    </>
  );
}

/** 대본을 승인하지 않고 주소로 들어왔을 때. */
function ScriptFirst({ detail }: { readonly detail: ProjectDetail }) {
  const p = detail.project;
  const next = p.stages.PLAN?.status === 'APPROVED' ? 'SCRIPT' : 'PLAN';
  return (
    <div className="card empty">
      <div className="big">{SCREEN_ICONS.finish()}</div>
      <b>대본을 승인하면 영상을 만들 수 있습니다</b>
      <a
        className="btn primary"
        href={appUrl(screenPath({ screen: next === 'PLAN' ? 'plan' : 'script', projectId: p.id }))}
        onClick={onLink}
      >
        {STAGE_LABELS[next]} 단계로 이동
      </a>
    </div>
  );
}

const PRODUCTION_HINTS: Readonly<Record<Production, string>> = {
  AI: '대본에 맞춰 화면을 코드로 그리고 AI 음성을 입힙니다. 도식, 표, 코드로 설명하는 영상에 맞습니다.',
  SHOOT: '장면과 촬영 준비 목록을 만듭니다. 촬영하고 편집한 파일을 업로드하면 유튜브까지 이어집니다.',
};

/** 제작 방식. 고른 뒤에도 바꿀 수 있다. */
function Picker(props: { readonly projectId: number; readonly production: Production | null; readonly video: EpisodeView | null }) {
  const { projectId, production, video } = props;
  const [busy, setBusy] = useState(false);
  const blocked = video !== null && isBusy(video) ? '진행 중인 작업이 끝난 뒤 바꿀 수 있습니다' : null;
  const pick = async (next: Production) => {
    if (next === 'AI' && video?.ownVideo === true) {
      const yes = await confirmAsk('AI 제작으로 바꿀까요?', '업로드한 완성 파일 대신 대본으로 새 영상을 만듭니다.', '바꾸기', 'plain');
      if (!yes) {
        return;
      }
    }
    setBusy(true);
    try {
      const { job } = await api.setProduction(projectId, next);
      toast(
        job === null
          ? `제작 방식을 「${PRODUCTION_LABELS[next]}」으로 정했습니다.`
          : `「${PRODUCTION_LABELS[next]}」으로 ${next === 'AI' ? '영상을' : '장면을'} 만들기 시작합니다.`,
        'ok',
      );
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card">
      <h2>{production === null ? '제작 방식을 선택하세요' : '제작 방식'}</h2>
      <div className="picks" role="group" aria-label="제작 방식">
        {PRODUCTIONS.map((x) => (
          <button
            key={x}
            type="button"
            className="pick"
            aria-pressed={production === x}
            disabled={busy || (blocked !== null && production !== x)}
            title={production === x ? undefined : (blocked ?? undefined)}
            onClick={() => production !== x && void pick(x)}
          >
            <b>
              {PRODUCTION_LABELS[x]}
              {production === x && (
                <span className="badge ok">
                  <Check /> 선택함
                </span>
              )}
            </b>
            <span className="hint">{PRODUCTION_HINTS[x]}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** AI 제작에서 알아야 할 것: 대본이 바뀌었거나 길다. */
function AiNotes(props: { readonly video: EpisodeView | null; readonly scriptVersion: number; readonly readingSec: number }) {
  const { video, scriptVersion, readingSec } = props;
  const old = video !== null && !video.ownVideo && !isBusy(video) && video.visual !== null && video.scriptVersion !== scriptVersion;
  return (
    <>
      {old && (
        <div className="callout warn">
          이 영상은 대본 v{video.scriptVersion}로 만들었고, 승인한 대본은 v{scriptVersion}입니다. 「화면 다시 구성」을 누르면 새 대본으로
          만듭니다.
        </div>
      )}
      {readingSec > LONG_SCRIPT_SEC && (
        <div className="callout warn">
          대본을 읽는 시간이 {seconds(Math.round(readingSec))}입니다. {LONG_SCRIPT_SEC / 60}분이 넘으면 화면 구성이 실패할 수 있으니, 대본을
          줄이세요.
        </div>
      )}
    </>
  );
}

function OwnVideoCard({ projectId }: { readonly projectId: number }) {
  return (
    <section className="card lec-steps">
      <div className="row lec-bar">
        <h2>완성 파일</h2>
        <span className="hint">촬영과 편집을 마친 영상(MP4, MOV, WEBM)</span>
        <span className="sp" />
        <OwnVideoButton projectId={projectId} episodeId={null} hasVideo={false} primary />
      </div>
    </section>
  );
}

async function setClosed(projectId: number, closed: boolean): Promise<void> {
  try {
    await api.setClosed(projectId, closed);
  } catch (e) {
    toastError(e);
  }
}

function Closed({ projectId }: { readonly projectId: number }) {
  return (
    <div className="callout info">
      <span style={{ flex: 1 }}>업로드하지 않고 마친 영상입니다.</span>
      <button type="button" className="btn sm" onClick={() => void setClosed(projectId, false)}>
        다시 열기
      </button>
    </div>
  );
}

function CloseRow({ projectId }: { readonly projectId: number }) {
  return (
    <div className="row close-row">
      <span className="hint">유튜브에 업로드하지 않을 영상이면 여기서 마칠 수 있습니다. 언제든 다시 열 수 있습니다.</span>
      <button type="button" className="btn sm" onClick={() => void setClosed(projectId, true)}>
        업로드하지 않고 마치기
      </button>
    </div>
  );
}
