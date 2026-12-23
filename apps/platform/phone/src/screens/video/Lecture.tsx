import { useEffect, useState } from 'react';

import { duration } from '../../lib/format.ts';
import { usePoll } from '../../lib/poll.ts';
import {
  type Episode,
  EPISODE_ACTIONS,
  type EpisodeAction,
  episodeActions,
  episodeBusy,
  episodeStatus,
  type Lecture,
  type LectureSettings,
  PRIVACY,
  splitBlocked,
  topicsWaiting,
} from '../../lib/video.ts';
import { useHub } from '../../ui/hub-context.tsx';
import { Act, Badge, Empty, Loaded, Note, Section } from '../../ui/parts.tsx';

const ASKS: Partial<Readonly<Record<EpisodeAction, string>>> = {
  publish: '누구나 유튜브에서 볼 수 있게 됩니다. 공개할까요?',
  unpublish: '비공개로 되돌릴까요?',
  reupload: '유튜브에 새 영상이 하나 더 생깁니다. 올릴까요?',
  rerender: '영상을 다시 만들까요?',
};

export function LectureView({
  project,
  notes,
  busy,
  reloadProject,
}: {
  readonly project: number;
  readonly notes: number;
  /** 이 프로젝트의 작업이 줄에 있거나 돈다 */
  readonly busy: boolean;
  readonly reloadProject: () => Promise<void>;
}) {
  const hub = useHub();
  const at = `/api/projects/${project}/lecture`;
  const poll = usePoll<Lecture>(
    `lecture:${project}`,
    () => hub.get('video', at),
    (l) => (busy || l?.episodes.some(episodeBusy) === true ? 5000 : 10_000),
  );
  const youtube = usePoll<{ readonly connected: boolean }>('youtube', () => hub.get('video', '/api/youtube'), null);
  const start = async (path: string, done: string): Promise<string> => {
    await hub.act('video', 'POST', path);
    await Promise.all([poll.reload(), reloadProject()]);
    return done;
  };
  // 작업이 시작되거나 끝난 때에 편 목록을 바로 다시 읽는다
  useEffect(() => void poll.reload(), [busy, poll.reload]);
  return (
    <Loaded from={poll}>
      {(l) => {
        const blocked = splitBlocked(l, notes, busy);
        const split = (
          <Act
            kind={l.episodes.length === 0 ? 'main' : 'plain'}
            disabled={blocked !== null}
            {...(l.episodes.length === 0 ? {} : { ask: '지금 편 목록을 삭제하고 새로 나눌까요?' })}
            run={() => start(`${at}/topics`, '주제를 나누기 시작했습니다.')}
          >
            {l.episodes.length === 0 ? '주제 나누기' : '주제 다시 나누기'}
          </Act>
        );
        return (
          <>
            {topicsWaiting(l) && (
              <div className="card wait">
                <p className="card-title">이 주제들로 만들까요?</p>
                <p>아래 편 제목과 목표를 보고 승인하면 편마다 대본과 화면을 씁니다.</p>
                <Act kind="main" run={() => start(`${at}/write`, '대본을 쓰기 시작했습니다.')}>
                  주제 승인
                </Act>
              </div>
            )}
            <Section title={l.episodes.length === 0 ? '편' : `편 ${l.episodes.length}`}>
              {l.episodes.length === 0 && <Empty>{blocked ?? '노트를 읽고 10분 안팎의 편으로 나눕니다.'}</Empty>}
              {l.episodes.map((e) => (
                <EpisodeCard
                  key={e.id}
                  e={e}
                  youtube={youtube.data?.connected === true}
                  reload={async () => void (await Promise.all([poll.reload(), reloadProject()]))}
                />
              ))}
              {(l.episodes.length === 0 || blocked === null) && split}
            </Section>
            {youtube.data?.connected === false && <Note>유튜브에 연결하지 않았습니다. 연결은 PC의 영상 플랫폼 화면에서 합니다.</Note>}
            <Auto settings={l.settings} path={`${at}/settings`} reload={poll.reload} />
          </>
        );
      }}
    </Loaded>
  );
}

function EpisodeCard({ e, youtube, reload }: { readonly e: Episode; readonly youtube: boolean; readonly reload: () => Promise<void> }) {
  const hub = useHub();
  const [all, setAll] = useState(false);
  const st = episodeStatus(e.status);
  const actions = episodeActions(e, youtube);
  const run = async (a: EpisodeAction): Promise<string> => {
    const at = `/api/episodes/${e.id}`;
    if (a === 'publish' || a === 'unpublish') {
      await hub.act('video', 'PUT', `${at}/privacy`, { privacy: a === 'publish' ? 'public' : 'private' });
    } else {
      await hub.act('video', 'POST', `${at}/${a === 'write' ? 'write' : a === 'upload' || a === 'reupload' ? 'upload' : 'render'}`);
    }
    await reload();
    return a === 'publish' ? '공개로 바꿨습니다.' : a === 'unpublish' ? '비공개로 되돌렸습니다.' : '작업을 시작했습니다.';
  };
  const button = (a: EpisodeAction, i: number) => {
    const ask = a === 'write' && e.visual !== null ? '지금 대본과 화면을 새로 쓸까요?' : ASKS[a];
    return (
      <Act key={a} kind={i === 0 ? 'main' : 'plain'} {...(ask === undefined ? {} : { ask })} run={() => run(a)}>
        {a === 'write' && e.visual === null && e.status === 'PLANNED' ? '대본, 화면 쓰기' : EPISODE_ACTIONS[a]}
      </Act>
    );
  };
  return (
    <div className="card">
      <p className="card-title">
        {e.number}편: {e.visual?.title ?? e.title} <Badge tone={st.tone}>{st.label}</Badge>
      </p>
      <p>{e.goal}</p>
      <p className="muted">
        {e.videoSec === null ? `목표 ${duration(e.targetSec)}` : `영상 ${duration(e.videoSec)}`}
        {e.youtube !== null && `, 유튜브 ${PRIVACY[e.youtube.privacy]}`}
      </p>
      {e.error !== null && e.status === 'FAILED' && <p className="error">{e.error}</p>}
      {e.visual !== null && (
        <details>
          <summary>대본 보기({e.visual.scenes.length}장면)</summary>
          <ol>
            {e.visual.scenes.map((s) => (
              <li key={s.id}>
                {s.heading !== null && <b>{s.heading} </b>}
                {s.beats.map((b) => b.say).join(' ')}
              </li>
            ))}
          </ol>
        </details>
      )}
      <div className="actions">
        {e.youtube !== null && (
          <a className="btn plain" href={e.youtube.url} target="_blank" rel="noreferrer">
            유튜브에서 보기
          </a>
        )}
        {actions.slice(0, 1).map(button)}
        {all && actions.slice(1).map((a, i) => button(a, i + 1))}
        {actions.length > 1 && !all && (
          <button className="btn plain" onClick={() => setAll(true)}>
            더 보기
          </button>
        )}
      </div>
    </div>
  );
}

function Auto({
  settings,
  path,
  reload,
}: {
  readonly settings: LectureSettings;
  readonly path: string;
  readonly reload: () => Promise<void>;
}) {
  const hub = useHub();
  const row = (key: keyof LectureSettings, name: string, on: string, off: string) => (
    <div className="setting">
      <span>
        {name}
        <span className="muted">{settings[key] ? on : off}</span>
      </span>
      <Act
        run={async () => {
          await hub.act('video', 'PUT', path, { [key]: !settings[key] });
          await reload();
        }}
      >
        {settings[key] ? '끄기' : '켜기'}
      </Act>
    </div>
  );
  return (
    <Section title="진행 방식">
      {row('approveTopics', '주제 승인 받기', '주제를 나눈 뒤 기다립니다.', '바로 대본을 씁니다.')}
      {row('approveScripts', '대본 승인 받기', '대본을 쓴 뒤 기다립니다.', '바로 영상을 만듭니다.')}
      {row('autoUpload', '유튜브에 자동으로 올리기', '영상이 나오면 비공개로 올립니다.', '올리기를 직접 누릅니다.')}
    </Section>
  );
}
