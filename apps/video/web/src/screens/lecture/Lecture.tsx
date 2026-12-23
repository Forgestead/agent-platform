import type { LectureSettings, VideoStats } from '@api/lecture.ts';
import { screenPath } from '@api/screens.ts';
import type { ProjectDetail } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { useState } from 'react';

import { api } from '../../lib/api.ts';
import { seconds } from '../../lib/format.ts';
import { courseOf, isBusy, lectureSummary, waitingTopicApproval } from '../../lib/lecture.ts';
import { onLink } from '../../lib/router.ts';
import { aboutProject, useLoad } from '../../lib/use-load.ts';
import { ProjectSettingsBar } from '../../shell/ProjectSettings.tsx';
import { confirmAsk } from '../../ui/confirm.tsx';
import { Video } from '../../ui/icons.tsx';
import { toastError } from '../../ui/toast.tsx';
import { EpisodeCard } from './EpisodeCard.tsx';
import { YouTubeCard } from './YouTubeCard.tsx';

/**
 * 강의 영상: 정리 노트 -> 주제 나누기 -> 편마다 대본, 화면 -> 영상 -> 유튜브(비공개) -> 확인 뒤 공개.
 * 설계: server `docs/specs/2026-12-21-lecture-video.md`. 상태 전이는 서버가 409 로 막고, 화면은 보일 단추만 고른다.
 */
export function Lecture({ detail }: { readonly detail: ProjectDetail }) {
  const projectId = detail.project.id;
  const lecture = useLoad(`lecture:${projectId}`, () => api.lecture(projectId), aboutProject(projectId));
  const youtube = useLoad(
    'youtube',
    () => api.youtube(),
    () => false,
  );
  const uploaded =
    lecture.data?.episodes
      .filter((e) => e.youtube !== null)
      .map((e) => e.youtube!.videoId)
      .join(',') ?? '';
  const connected = youtube.data?.connected === true;
  // 통계는 올린 영상 목록이 바뀔 때만 다시 읽는다(작업 알림마다 유튜브 API 를 부르지 않게)
  const stats = useLoad(
    `yt-stats:${projectId}:${uploaded}:${connected}`,
    () => (connected && uploaded !== '' ? api.youtubeStats(projectId) : Promise.resolve([] as VideoStats[])),
    () => false,
  );
  const notes = detail.briefs.length;
  const head = (
    <div className="head">
      <h1>강의 영상</h1>
      <span className="sub">정리 노트로 주제별 편을 나누고, 영상을 만들어 유튜브에 올립니다</span>
      <span className="sp" />
      <ProjectSettingsBar project={detail.project} />
    </div>
  );
  const data = lecture.data;
  if (data === null) {
    return (
      <>
        {head}
        {lecture.error !== null ? (
          <div className="callout err">{lecture.error}</div>
        ) : (
          <div className="card">
            <div className="skel" style={{ width: '45%' }} />
          </div>
        )}
      </>
    );
  }
  const list = data.episodes;
  const sum = lectureSummary(list);
  const statsOf = new Map((stats.data ?? []).map((s) => [s.episodeId, s]));
  const anyBusy = list.some(isBusy);
  const anyWritten = list.some((e) => e.visual !== null);

  const split = async () => {
    if (list.length > 0 && !(await confirmAsk('주제를 다시 나눌까요?', '지금 편 목록을 지우고 새로 나눕니다.', '다시 나누기', 'plain'))) {
      return;
    }
    try {
      await api.splitTopics(projectId);
    } catch (e) {
      toastError(e);
    }
  };
  const approveTopics = async () => {
    try {
      await api.writeAll(projectId);
    } catch (e) {
      toastError(e);
    }
  };

  return (
    <>
      {head}
      {detail.project.category !== 'LECTURE' && (
        <div className="callout info">이 프로젝트의 분류는 강의가 아닙니다. 강의 영상은 분류와 상관없이 만들 수 있습니다.</div>
      )}
      <YouTubeCard status={youtube.data} reload={youtube.reload} />
      <SettingsCard projectId={projectId} projectName={detail.project.name} settings={data.settings} />

      <section className="card lec-steps">
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <h2>편</h2>
          <span className="hint">
            {sum.episodes === 0
              ? '아직 나누지 않았습니다'
              : `${sum.episodes}편, 영상 ${sum.withVideo}편(${seconds(Math.round(sum.videoSec))}), 유튜브 ${sum.uploaded}편, 공개 ${sum.published}편`}
          </span>
          <span className="sp" />
          {waitingTopicApproval(data.settings.approveTopics, list) && (
            <button className="btn sm primary" onClick={() => void approveTopics()}>
              주제 승인(대본 쓰기 시작)
            </button>
          )}
          <button
            className={`btn sm${list.length === 0 ? ' primary' : ''}`}
            disabled={notes === 0 || anyBusy || anyWritten}
            title={
              notes === 0
                ? '정리 노트(md, txt)를 먼저 올리세요'
                : anyBusy
                  ? '작업이 끝난 뒤 다시 하세요'
                  : anyWritten
                    ? '대본을 쓴 편이 있어 다시 나눌 수 없습니다'
                    : undefined
            }
            onClick={() => void split()}
          >
            {list.length === 0 ? '주제 나누기' : '다시 나누기'}
          </button>
        </div>
        {notes === 0 && (
          <p className="hint">
            강의 정리 노트(md, txt)를{' '}
            <a href={appUrl(screenPath({ screen: 'materials', projectId }))} onClick={onLink}>
              자료 화면
            </a>
            의 「설명」에 올리세요. 강의 자료(PDF, PPTX)는 참고로만 읽고 화면은 새로 그립니다.
          </p>
        )}
      </section>

      {list.length === 0 ? (
        <div className="card empty">
          <div className="big">
            <Video />
          </div>
          <b>정리 노트로 강의 영상을 만듭니다</b>
          <ol>
            <li>자료 화면의 「설명」에 강의 정리 노트를 올립니다.</li>
            <li>「주제 나누기」를 누르면 Claude 가 10분 안팎의 편으로 나눕니다.</li>
            <li>편마다 대본과 화면을 쓰고, AI 목소리로 영상을 만들어 유튜브에 비공개로 올립니다.</li>
            <li>영상을 확인하고 「공개로 바꾸기」를 누릅니다.</li>
          </ol>
        </div>
      ) : (
        list.map((ep) => <EpisodeCard key={ep.id} ep={ep} connected={connected} stats={statsOf.get(ep.id)} />)
      )}
      {stats.error !== null && <div className="callout warn">유튜브 통계를 읽지 못했습니다: {stats.error}</div>}
    </>
  );
}

/** 자동 진행 설정과 과목 이름(유튜브 재생목록). */
function SettingsCard({
  projectId,
  projectName,
  settings,
}: {
  readonly projectId: number;
  readonly projectName: string;
  readonly settings: LectureSettings;
}) {
  const [course, setCourse] = useState(settings.course ?? '');
  const save = async (patch: Partial<LectureSettings>) => {
    try {
      await api.lectureSettings(projectId, patch);
    } catch (e) {
      toastError(e);
    }
  };
  const toggle = (key: 'approveTopics' | 'approveScripts' | 'autoUpload', label: string, hint: string) => (
    <label className="row lec-toggle">
      <span className="sw">
        <input type="checkbox" checked={settings[key]} onChange={(e) => void save({ [key]: e.target.checked })} />
        <i />
      </span>
      <span>
        <b>{label}</b> <span className="hint">{hint}</span>
      </span>
    </label>
  );
  return (
    <section className="card lec-settings">
      <h2>진행 설정</h2>
      {toggle('approveTopics', '주제 승인', '주제를 나눈 뒤 멈추고 기다립니다')}
      {toggle('approveScripts', '대본 승인', '편마다 대본, 화면을 쓴 뒤 멈추고 기다립니다')}
      {toggle('autoUpload', '자동 올리기', '영상이 나오면 유튜브에 비공개로 올립니다(연결했을 때)')}
      <label className="fld">
        <span>과목 이름(유튜브 재생목록)</span>
        <input
          className="in"
          value={course}
          maxLength={100}
          placeholder={courseOf(null, projectName)}
          onChange={(e) => setCourse(e.target.value)}
          onBlur={() => {
            if (course.trim() !== (settings.course ?? '')) {
              void save({ course: course.trim() === '' ? null : course.trim() });
            }
          }}
        />
      </label>
    </section>
  );
}
